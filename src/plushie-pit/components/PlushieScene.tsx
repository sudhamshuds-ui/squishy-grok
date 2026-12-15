import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import { computeFaceSquishOffset, MAX_SQUISH_NEIGHBORS } from '../materials/squishMaterial';
import { getPlushieById } from '../registry';
import type {
  ContainerDimensions,
  CursorTracker,
  GrokExpression,
  PhysicsSquishConfig,
  PlushieDefinition,
  PlushieInstance,
} from '../types';
import { ContainerWalls } from './ContainerWalls';
import { PlushieBody, type PlushieRuntimeHandle } from './PlushieBody';

export interface ProjectedCavityBounds {
  width: number;
  height: number;
  centerYOffset: number;
}

export interface GyroTiltState {
  active: boolean;
  x: number;
  y: number;
}

interface PlushieSceneProps {
  container: ContainerDimensions;
  registry: PlushieDefinition[];
  plushies: PlushieInstance[];
  maxCount: number;
  config: PhysicsSquishConfig;
  backgroundColor: string;
  darkMode: boolean;
  clearing?: boolean;
  edgeToEdgeMobile?: boolean;
  tiltRef?: { current: GyroTiltState };
  onSpawnAt: (x: number, y: number, z?: number) => void;
  onTapRipple?: (clientX: number, clientY: number) => void;
  onBoundsProject?: (bounds: ProjectedCavityBounds) => void;
  onHeroReady?: () => void;
}

// Reusable scratch vectors (zero allocations in useFrame)
const _tmpDir = new THREE.Vector3();
const _tmpLocal = new THREE.Vector3();
const _tmpVel = new THREE.Vector3();
const _tmpAccel = new THREE.Vector3();
const _tmpForce = new THREE.Vector3();
const _tmpTorque = new THREE.Vector3();
const _tmpCursorDelta = new THREE.Vector3();
const _tmpGrabTarget = new THREE.Vector3();
const _tmpForward = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpCross = new THREE.Vector3();
const _tmpLookDir = new THREE.Vector3();
const _worldForward = new THREE.Vector3(0, 0, 1);
const _worldUp = new THREE.Vector3(0, 1, 0);
const _tmpBounceDir = new THREE.Vector3();
const _tmpBounceColor = new THREE.Color();
const _lightBgColor = new THREE.Color('#f6f5f2');
const _darkBgColor = new THREE.Color('#090a10');
const _projTL = new THREE.Vector3();
const _projBR = new THREE.Vector3();

const DARK_AURA_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DARK_AURA_FRAG = /* glsl */ `
uniform float uDarkMode;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r2 = dot(p, p);
  float glow = exp(-r2 * 2.4) * uDarkMode;
  // Subtle dreamy indigo-violet-coral nebula aura behind the floating cluster in dark mode
  vec3 c1 = vec3(0.32, 0.22, 0.78);
  vec3 c2 = vec3(0.75, 0.24, 0.56);
  vec3 c3 = vec3(0.14, 0.58, 0.72);
  vec3 tint = mix(c1, c2, smoothstep(-0.6, 0.7, p.x));
  tint = mix(tint, c3, smoothstep(-0.7, 0.7, -p.y) * 0.45);
  gl_FragColor = vec4(tint * glow * 0.34, glow * 0.34);
}
`;
const _neighborScratch = Array.from({ length: MAX_SQUISH_NEIGHBORS }, () => ({
  distSq: Infinity,
  index: -1,
}));
const _handlesScratch: PlushieRuntimeHandle[] = [];

const DRAG_THRESHOLD_WORLD = 0.14;

/**
 * Keeps the portrait container (5.4 × 6.4) comfortably framed across desktop
 * and narrow mobile screens with generous breathing room above the floating dock,
 * and projects its exact 3D bounding-box footprint into viewport pixels.
 */
function ResponsiveCameraRig({
  container,
  edgeToEdgeMobile = false,
  onBoundsProject,
}: {
  container: ContainerDimensions;
  edgeToEdgeMobile?: boolean;
  onBoundsProject?: (bounds: ProjectedCavityBounds) => void;
}) {
  const { camera, size } = useThree();

  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const w = Math.max(1, size.width);
    const h = Math.max(1, size.height);
    const aspect = Math.max(0.36, w / h);
    const vFovRad = THREE.MathUtils.degToRad(camera.fov);
    const halfTanV = Math.tan(vFovRad * 0.5);
    const halfTanH = halfTanV * aspect;

    // Adaptive framing:
    // - Mobile phones (edgeToEdgeMobile): hug the phone's physical glass edges with clean status-bar + dock clearance
    // - Desktop: generous centered gallery margins
    const isShortViewport = h < 520;
    const widthMargin = edgeToEdgeMobile ? 1.03 : aspect < 0.72 ? 1.15 : 1.4;
    const heightMargin = edgeToEdgeMobile
      ? isShortViewport
        ? 1.24
        : 1.14
      : isShortViewport
        ? 1.56
        : 1.48;

    const targetH = container.height * heightMargin;
    const targetW = container.width * widthMargin;

    const distV = (targetH * 0.5) / halfTanV;
    const distH = (targetW * 0.5) / halfTanH;
    const zDist = Math.max(distV, distH, edgeToEdgeMobile ? 9.6 : 11.4);

    // Shift lookAt slightly down so the 3D cavity sits cleanly above the bottom floating dock
    const dockShiftY = edgeToEdgeMobile
      ? isShortViewport
        ? -0.34
        : -0.22
      : isShortViewport
        ? -0.46
        : -0.34;
    camera.position.set(0, dockShiftY + 0.04, zDist);
    camera.lookAt(0, dockShiftY, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    if (onBoundsProject && size.width > 0 && size.height > 0) {
      const halfW = container.width * 0.5;
      const halfH = container.height * 0.5;
      // Match the exact hover/bounding interaction plane (depth * 0.28) pixel-for-pixel
      const projZ = container.depth * 0.28;
      _projTL.set(-halfW, halfH, projZ).project(camera);
      _projBR.set(halfW, -halfH, projZ).project(camera);
      const leftPx = (_projTL.x * 0.5 + 0.5) * size.width;
      const rightPx = (_projBR.x * 0.5 + 0.5) * size.width;
      const topPx = (0.5 - _projTL.y * 0.5) * size.height;
      const bottomPx = (0.5 - _projBR.y * 0.5) * size.height;
      onBoundsProject({
        width: Math.max(0, rightPx - leftPx),
        height: Math.max(0, bottomPx - topPx),
        centerYOffset: (topPx + bottomPx) * 0.5 - size.height * 0.5,
      });
    }
  }, [
    camera,
    size.width,
    size.height,
    container.height,
    container.width,
    container.depth,
    edgeToEdgeMobile,
    onBoundsProject,
  ]);

  return null;
}

export function PlushieScene({
  container,
  registry,
  plushies,
  maxCount,
  config,
  backgroundColor,
  darkMode,
  clearing = false,
  edgeToEdgeMobile = false,
  tiltRef,
  onSpawnAt,
  onTapRipple,
  onBoundsProject,
  onHeroReady,
}: PlushieSceneProps) {
  const handlesRef = useRef<Map<number, PlushieRuntimeHandle>>(new Map());
  const heroReadyFiredRef = useRef(false);
  const onHeroReadyRef = useRef(onHeroReady);
  const smoothTiltRef = useRef({ x: 0, y: 0 });
  const configRef = useRef(config);
  const darkModeTargetRef = useRef(darkMode ? 1 : 0);
  const darkModeSmoothRef = useRef(darkMode ? 1 : 0);
  const clearingRef = useRef(clearing);
  const clearScaleRef = useRef(1);
  const bgRef = useRef<THREE.Color | null>(null);
  const auraMeshRef = useRef<THREE.Mesh | null>(null);
  const auraMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const auraInitialUniforms = useMemo(() => ({ uDarkMode: { value: 0 } }), []);
  const isFullRef = useRef(plushies.length >= maxCount);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    onHeroReadyRef.current = onHeroReady;
  }, [onHeroReady]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    darkModeTargetRef.current = darkMode ? 1 : 0;
  }, [darkMode]);

  useEffect(() => {
    clearingRef.current = clearing;
    if (!clearing) {
      clearScaleRef.current = 1;
    }
  }, [clearing]);

  useEffect(() => {
    _lightBgColor.set(backgroundColor);
  }, [backgroundColor]);

  useEffect(() => {
    isFullRef.current = plushies.length >= maxCount;
  }, [plushies.length, maxCount]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = mq.matches;
    const onChange = (ev: MediaQueryListEvent) => {
      reducedMotionRef.current = ev.matches;
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const lastSpawnTimeRef = useRef(0);
  const lastSpawnPosRef = useRef(new THREE.Vector2(999, 999));

  const cursorRef = useRef<CursorTracker>({
    active: false,
    position: new THREE.Vector3(0, 0, 0.35),
    target: new THREE.Vector3(0, 0, 0.35),
    velocity: new THREE.Vector3(),
    activity: 0,
    pokePulse: 0,
    activePointerId: null,
    isPointerDown: false,
    isDragging: false,
    downPos: new THREE.Vector3(),
    downTime: 0,
    velHistory: [
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
    ],
    velHistoryIndex: 0,
    grabbedId: null,
    grabOffset: new THREE.Vector3(),
  });

  const registerHandle = useCallback((id: number, handle: PlushieRuntimeHandle) => {
    handlesRef.current.set(id, handle);
  }, []);

  const handleVisualReady = useCallback(() => {
    if (!heroReadyFiredRef.current) {
      heroReadyFiredRef.current = true;
      onHeroReadyRef.current?.();
    }
  }, []);

  const unregisterHandle = useCallback((id: number) => {
    handlesRef.current.delete(id);
  }, []);

  // Soft radial spread burst on tap (replaces Boop button with direct spatial interaction)
  const triggerTapSpread = useCallback((tapX: number, tapY: number, tapZ: number) => {
    const spreadRadius = 3.8;
    handlesRef.current.forEach((h) => {
      try {
        const pos = h.body.translation();
        const dx = pos.x - tapX;
        const dy = pos.y - tapY;
        const dz = (pos.z - tapZ) * 0.65;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > spreadRadius) return;

        const falloff = Math.pow(1 - dist / spreadRadius, 1.35);
        const mass = Math.max(0.15, h.body.mass());
        const invDist = dist > 1e-4 ? 1 / dist : 0;

        // If tapped dead-center on a plushie, pick a soft random radial direction
        const dirX = dist > 1e-4 ? dx * invDist : Math.cos(h.id * 2.399);
        const dirY = dist > 1e-4 ? dy * invDist : Math.sin(h.id * 2.399);
        const dirZ = dist > 1e-4 ? dz * invDist : (Math.random() - 0.5) * 0.5;

        const strength = (1.15 + falloff * 1.85) * falloff * mass;
        h.body.applyImpulse(
          {
            x: dirX * strength,
            y: dirY * strength,
            z: dirZ * strength * 0.45,
          },
          true,
        );
        h.body.applyTorqueImpulse(
          {
            x: -dirY * 0.08 * falloff * mass,
            y: dirX * 0.08 * falloff * mass,
            z: (Math.random() - 0.5) * 0.07 * falloff * mass,
          },
          true,
        );
        h.squashVelocity += 2.6 * falloff;
        // Immediate expressive surprise/squish pop on tap spread!
        if (falloff > 0.22) {
          h.currentExpr = falloff > 0.62 ? 'squish' : 'surprised';
          h.exprHoldUntil = performance.now() * 0.001 + 0.55;
        }
      } catch {
        // Ignore bodies in teardown
      }
    });
  }, []);

  // Global pointerup safeguard matching the active pointerId
  useEffect(() => {
    const handleWindowPointerUp = (ev: PointerEvent) => {
      const c = cursorRef.current;
      if (c.activePointerId !== null && ev.pointerId !== c.activePointerId) return;
      c.activePointerId = null;
      c.isPointerDown = false;
      c.isDragging = false;
      c.grabbedId = null;
      if (ev.pointerType === 'touch') {
        c.active = false;
      }
    };
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, []);

  // Clamp spawn coordinates safely inside the invisible portrait cavity
  const clampToContainer = useCallback(
    (x: number, y: number): [number, number] => {
      const padX = Math.max(0.58, container.width * 0.11);
      const padY = Math.max(0.58, container.height * 0.095);
      return [
        THREE.MathUtils.clamp(x, -container.width * 0.5 + padX, container.width * 0.5 - padX),
        THREE.MathUtils.clamp(y, -container.height * 0.5 + padY, container.height * 0.5 - padY),
      ];
    },
    [container.width, container.height],
  );

  const handlePointerEnter = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      const c = cursorRef.current;
      if (c.activePointerId !== null && e.pointerId !== c.activePointerId) return;
      c.active = true;
      c.target.set(e.point.x, e.point.y, container.depth * 0.18);
      c.position.copy(c.target);

      // Immediate juicy spawn on first hover when only the starter hero bot is present
      if (!isFullRef.current && handlesRef.current.size <= 1) {
        const [sx, sy] = clampToContainer(e.point.x, e.point.y);
        lastSpawnTimeRef.current = performance.now();
        lastSpawnPosRef.current.set(sx, sy);
        onSpawnAt(sx, sy);
      }
    },
    [clampToContainer, container.depth, onSpawnAt],
  );

  const handlePointerMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      const c = cursorRef.current;
      // Multi-touch protection: ignore secondary touches while a drag/press is active
      if (c.activePointerId !== null && e.pointerId !== c.activePointerId) return;

      const isTouch = e.pointerType === 'touch';
      c.active = true;
      c.target.set(e.point.x, e.point.y, container.depth * 0.18);

      // On touch while NOT full: dragging paints a smooth stream of plushies along the finger
      if (isTouch && c.isPointerDown && !isFullRef.current) {
        const now = performance.now();
        const dtMs = now - lastSpawnTimeRef.current;
        const distMoved = Math.hypot(
          e.point.x - lastSpawnPosRef.current.x,
          e.point.y - lastSpawnPosRef.current.y,
        );

        if ((dtMs >= 85 && distMoved >= 0.22) || dtMs >= 210) {
          const [sx, sy] = clampToContainer(
            e.point.x + (Math.random() - 0.5) * 0.2,
            e.point.y + (Math.random() - 0.5) * 0.2,
          );
          lastSpawnTimeRef.current = now;
          lastSpawnPosRef.current.set(e.point.x, e.point.y);
          onSpawnAt(sx, sy);
        }
        return;
      }

      // Disambiguate click-drag from tap after small hysteresis threshold
      if (c.isPointerDown && !c.isDragging) {
        const moved = Math.hypot(
          e.point.x - c.downPos.x,
          e.point.y - c.downPos.y,
        );
        if (moved >= DRAG_THRESHOLD_WORLD) {
          c.isDragging = true;
        }
      }

      // Pause hover-spawning while actively dragging plushies around or when full
      if (isTouch || c.isDragging || isFullRef.current) return;

      const now = performance.now();
      const dtMs = now - lastSpawnTimeRef.current;
      const distMoved = Math.hypot(
        e.point.x - lastSpawnPosRef.current.x,
        e.point.y - lastSpawnPosRef.current.y,
      );

      if ((dtMs >= 95 && distMoved >= 0.24) || dtMs >= 260) {
        const [sx, sy] = clampToContainer(
          e.point.x + (Math.random() - 0.5) * 0.22,
          e.point.y + (Math.random() - 0.5) * 0.22,
        );
        lastSpawnTimeRef.current = now;
        lastSpawnPosRef.current.set(e.point.x, e.point.y);
        onSpawnAt(sx, sy);
      }
    },
    [clampToContainer, container.depth, onSpawnAt],
  );

  const handlePointerLeave = useCallback(() => {
    const c = cursorRef.current;
    if (!c.isDragging) {
      c.active = false;
    }
  }, []);

  const handlePointerDown = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      const c = cursorRef.current;
      // Ignore secondary touch points while primary pointer is active
      if (c.isPointerDown && c.activePointerId !== e.pointerId) return;

      const isTouch = e.pointerType === 'touch';
      const px = e.point.x;
      const py = e.point.y;
      const pz = container.depth * 0.18;

      c.activePointerId = e.pointerId;
      c.active = true;
      c.target.set(px, py, pz);
      c.position.set(px, py, pz);
      c.isPointerDown = true;
      c.isDragging = false;
      c.downPos.set(px, py, pz);
      c.downTime = performance.now();
      c.grabbedId = null;

      // On touch when NOT full: respond instantly on finger-down by spawning a plushie
      if (isTouch && !isFullRef.current) {
        const [sx, sy] = clampToContainer(px, py);
        lastSpawnTimeRef.current = performance.now();
        lastSpawnPosRef.current.set(px, py);
        onSpawnAt(sx, sy);
        onTapRipple?.(e.nativeEvent.clientX, e.nativeEvent.clientY);
        return;
      }

      // Find nearest plushie within grab radius and preserve its grab offset (1:1 tracking)
      let bestId: number | null = null;
      let bestDistSq = 1.45 * 1.45;
      handlesRef.current.forEach((h) => {
        const dx = h.worldPos.x - px;
        const dy = h.worldPos.y - py;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestId = h.id;
          c.grabOffset.set(dx, dy, h.worldPos.z - pz);
        }
      });
      c.grabbedId = bestId;
    },
    [clampToContainer, container.depth, onSpawnAt, onTapRipple],
  );

  const handlePointerUp = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      const c = cursorRef.current;
      if (c.activePointerId !== null && e.pointerId !== c.activePointerId) return;

      const isTouch = e.pointerType === 'touch';
      const wasDown = c.isPointerDown;
      const wasDragging = c.isDragging;
      const elapsed = performance.now() - c.downTime;

      c.activePointerId = null;
      c.isPointerDown = false;
      c.isDragging = false;
      c.grabbedId = null;

      // Release touch cursor activity when finger lifts so shader dimple fades cleanly
      if (isTouch) {
        c.active = false;
      }

      // Clean tap: spread bubbles outward (on touch when full, or on mouse anytime)
      const shouldSpread =
        wasDown && !wasDragging && elapsed < 360 && (!isTouch || isFullRef.current);

      if (shouldSpread) {
        c.pokePulse = 1.0;
        triggerTapSpread(e.point.x, e.point.y, container.depth * 0.12);
        onTapRipple?.(e.nativeEvent.clientX, e.nativeEvent.clientY);

        if (!isTouch && !isFullRef.current && handlesRef.current.size < 3) {
          const [sx, sy] = clampToContainer(e.point.x, e.point.y);
          lastSpawnTimeRef.current = performance.now();
          lastSpawnPosRef.current.set(sx, sy);
          onSpawnAt(sx, sy);
        }
      }
    },
    [clampToContainer, container.depth, onSpawnAt, onTapRipple, triggerTapSpread],
  );

  // Main 60fps zero-G physics, wind/turbulence, drag, squash & stretch, and squish shader loop
  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 1 / 30);
    const nowSec = performance.now() * 0.001;
    const cfg = configRef.current;
    const cursor = cursorRef.current;
    const reduceMotion = reducedMotionRef.current;

    // 0. Smoothly transition dark mode factor (ease brightness even under reduced motion)
    const dmAlpha = 1 - Math.exp(-8.5 * dt);
    darkModeSmoothRef.current = THREE.MathUtils.lerp(
      darkModeSmoothRef.current,
      darkModeTargetRef.current,
      dmAlpha,
    );
    const darkFactor = darkModeSmoothRef.current;
    if (auraMeshRef.current) {
      auraMeshRef.current.visible = darkFactor > 0.004;
    }
    if (auraMatRef.current) {
      auraMatRef.current.uniforms.uDarkMode.value = darkFactor;
    }
    if (bgRef.current) {
      bgRef.current.copy(_lightBgColor).lerp(_darkBgColor, darkFactor);
    }

    // Smooth organic deflate on Clear (140ms)
    if (clearingRef.current) {
      const clearAlpha = reduceMotion ? 1 : 1 - Math.exp(-24 * dt);
      clearScaleRef.current = THREE.MathUtils.lerp(clearScaleRef.current, 0.01, clearAlpha);
    } else {
      clearScaleRef.current = 1;
    }

    // 1. Smoothly update cursor tracker & 3-sample rolling pointer velocity window
    const prevX = cursor.position.x;
    const prevY = cursor.position.y;
    const prevZ = cursor.position.z;
    const lerpAlpha = 1 - Math.exp(-(cursor.isDragging ? 30 : 22) * dt);
    cursor.position.lerp(cursor.target, lerpAlpha);
    const invDt = dt > 1e-4 ? 1 / dt : 60;

    const sample = cursor.velHistory[cursor.velHistoryIndex];
    sample.set(
      THREE.MathUtils.clamp((cursor.position.x - prevX) * invDt, -16, 16),
      THREE.MathUtils.clamp((cursor.position.y - prevY) * invDt, -16, 16),
      THREE.MathUtils.clamp((cursor.position.z - prevZ) * invDt, -6, 6),
    );
    cursor.velHistoryIndex = (cursor.velHistoryIndex + 1) % cursor.velHistory.length;

    cursor.velocity.set(0, 0, 0);
    for (let s = 0; s < cursor.velHistory.length; s++) {
      cursor.velocity.add(cursor.velHistory[s]);
    }
    cursor.velocity.divideScalar(cursor.velHistory.length);

    const targetActivity = cursor.active ? 1 : 0;
    cursor.activity = THREE.MathUtils.lerp(
      cursor.activity,
      targetActivity,
      1 - Math.exp(-12 * dt),
    );
    cursor.pokePulse = Math.max(0, cursor.pokePulse - dt * 3.8);

    // 2. Snapshot live handles once per frame (reusing module scratch array — zero GC)
    _handlesScratch.length = 0;
    const handles = _handlesScratch;
    handlesRef.current.forEach((h) => {
      try {
        const t = h.body.translation();
        const r = h.body.rotation();
        h.worldPos.set(t.x, t.y, t.z);
        h.worldQuat.set(r.x, r.y, r.z, r.w);
        h.invQuat.copy(h.worldQuat).invert();
        handles.push(h);
      } catch {
        // Skip handles in teardown
      }
    });

    const count = handles.length;
    if (count === 0) return;

    const cursorPushRadius = 1.22;
    const cursorPushRadiusSq = cursorPushRadius * cursorPushRadius;
    const dragClusterRadius = 2.0;
    const dragClusterRadiusSq = dragClusterRadius * dragClusterRadius;

    // Calm dual wandering counter-rotating eddies (upper & lower cavity) so all 48 bots
    // continuously float, weave, and drift across the entire invisible portrait box without clumping
    const eddyShiftX = Math.sin(nowSec * 0.21) * 0.82;
    const eddyShiftY = Math.cos(nowSec * 0.16) * 0.44;
    const topEddyX = eddyShiftX;
    const topEddyY = 1.32 + eddyShiftY;
    const botEddyX = -eddyShiftX;
    const botEddyY = -1.32 - eddyShiftY;
    // Slowly breathes eddy circulation over ~30s for serene, organic motion
    const swirlSign = Math.sin(nowSec * 0.2);
    const swirlEnvelope =
      (swirlSign >= 0 ? 1 : -1) * (0.48 + 0.52 * Math.abs(swirlSign));

    const wallHalfW = container.width * 0.5;
    const wallHalfH = container.height * 0.5;
    const wallHalfD = container.depth * 0.5;
    const wallShockZone = 0.24;

    // Low-pass filter phone gyro tilt into a silky zero-G snowglobe drift vector
    const tiltAlpha = 1 - Math.exp(-7.5 * dt);
    const rawTilt = tiltRef?.current;
    const targetTiltX = rawTilt && rawTilt.active && !reduceMotion ? rawTilt.x : 0;
    const targetTiltY = rawTilt && rawTilt.active && !reduceMotion ? rawTilt.y : 0;
    smoothTiltRef.current.x = THREE.MathUtils.lerp(smoothTiltRef.current.x, targetTiltX, tiltAlpha);
    smoothTiltRef.current.y = THREE.MathUtils.lerp(smoothTiltRef.current.y, targetTiltY, tiltAlpha);
    const tiltX = smoothTiltRef.current.x;
    const tiltY = smoothTiltRef.current.y;
    const tiltMag = Math.hypot(tiltX, tiltY);
    const hasTilt = tiltMag > 0.015;

    // Keep full MAX_SQUISH_NEIGHBORS on both desktop & mobile so densely packed gyro piles never swap/pop shapes
    const maxSquishNeighbors = MAX_SQUISH_NEIGHBORS;

    // 3. Per-plushie calm zero-G floating, gyro tilt drift, free rolling, soft shock absorption, and reactive expressions
    for (let i = 0; i < count; i++) {
      const h = handles[i];
      const uniforms = h.squishUniforms;
      const mass = h.cachedMass;
      const invMeshScale = 1 / Math.max(0.05, h.meshScale);
      const lvInit = h.body.linvel();
      _tmpVel.set(lvInit.x, lvInit.y, lvInit.z);
      const avInit = h.body.angvel();
      _tmpTorque.set(0, 0, 0);

      const isSoloHero = count === 1;

      if (isSoloHero && tiltMag < 0.14) {
        // Solo starter bot: stays calmly centered, levitating gradually up & down while looking around
        const levY = reduceMotion ? 0.14 : 0.14 + Math.sin(nowSec * 1.55) * 0.15;
        const holdK = 8.0;
        const holdD = 4.0;
        _tmpForce.set(
          (0 - h.worldPos.x) * holdK - _tmpVel.x * holdD,
          (levY - h.worldPos.y) * holdK - _tmpVel.y * holdD,
          (0.14 - h.worldPos.z) * holdK - _tmpVel.z * holdD,
        );

        // Curious, organic look-around head turn (pauses softly at each glance; yields to cursor when hovering)
        let lookYaw = 0;
        let lookPitch = 0;
        if (!reduceMotion && cursor.activity < 0.12) {
          const glanceWave =
            Math.sin(nowSec * 0.85) * 0.72 + Math.sin(nowSec * 1.7 + 0.6) * 0.28;
          lookYaw = Math.tanh(glanceWave * 1.5) * 0.34;
          lookPitch = Math.sin(nowSec * 0.58 + 1.2) * 0.12;
        }
        _tmpLookDir.set(Math.sin(lookYaw), lookPitch, Math.cos(lookYaw)).normalize();
        _tmpForward.set(0, 0, 1).applyQuaternion(h.worldQuat);
        _tmpCross.crossVectors(_tmpForward, _tmpLookDir);
        _tmpUp.set(0, 1, 0).applyQuaternion(h.worldQuat);
        const upAlignZ = _tmpUp.x * _worldUp.y - _tmpUp.y * _worldUp.x;
        _tmpTorque.x += _tmpCross.x * 4.4 - avInit.x * 0.85;
        _tmpTorque.y += _tmpCross.y * 4.4 - avInit.y * 0.85;
        _tmpTorque.z += _tmpCross.z * 3.0 + upAlignZ * 2.2 - avInit.z * 0.85;
      } else {
        // 3a. Feather-light centering whisper (free in X/Y so bots roam the whole cavity; soft Z focal centering)
        _tmpForce.set(
          -h.worldPos.x * cfg.cozyPull * 0.2,
          -h.worldPos.y * cfg.cozyPull * 0.18,
          -h.worldPos.z * Math.max(0.32, cfg.cozyPull) * 0.82,
        );

        // 3a-2. Thin high-speed-only wall shock absorber (absorbs aggressive wall slams without shrinking the room)
        {
          const marginX = wallHalfW - h.visualRadius * 0.8;
          const marginY = wallHalfH - h.visualRadius * 0.8;
          const marginZ = wallHalfD - h.visualRadius * 0.72;

          const overX = Math.abs(h.worldPos.x) - (marginX - wallShockZone);
          if (overX > 0) {
            const signX = h.worldPos.x >= 0 ? 1 : -1;
            const excessV = _tmpVel.x * signX - 1.35;
            if (excessV > 0) {
              const depth = Math.min(1, overX / wallShockZone);
              _tmpForce.x -= signX * excessV * depth * 3.0;
            }
          }

          const overY = Math.abs(h.worldPos.y) - (marginY - wallShockZone);
          if (overY > 0) {
            const signY = h.worldPos.y >= 0 ? 1 : -1;
            const excessV = _tmpVel.y * signY - 1.35;
            if (excessV > 0) {
              const depth = Math.min(1, overY / wallShockZone);
              _tmpForce.y -= signY * excessV * depth * 3.0;
            }
          }

          const overZ = Math.abs(h.worldPos.z) - (marginZ - wallShockZone * 0.75);
          if (overZ > 0) {
            const signZ = h.worldPos.z >= 0 ? 1 : -1;
            const excessV = _tmpVel.z * signZ - 0.9;
            if (excessV > 0) {
              const depth = Math.min(1, overZ / (wallShockZone * 0.75));
              _tmpForce.z -= signZ * excessV * depth * 2.6;
            }
          }
        }

        // 3b. Calm, lively zero-G dual-eddy floating currents + free rolling torque (eased slightly while tilting)
        const baseTurb = reduceMotion ? cfg.turbulence * 0.14 : cfg.turbulence;
        const effectiveTurbulence = hasTilt ? baseTurb * 0.55 : baseTurb;
        if (effectiveTurbulence > 0.001) {
          const phase = h.id * 1.6180339;
          const px = h.worldPos.x * 0.54;
          const py = h.worldPos.y * 0.48;
          const pz = h.worldPos.z * 0.82;

          // 1) Upper + lower counter-rotating eddies -> graceful figure-8 circulation across the full frame
          const tdx = h.worldPos.x - topEddyX;
          const tdy = h.worldPos.y - topEddyY;
          const tDist = Math.hypot(tdx, tdy) + 0.58;
          const tWeight = 1 / (1 + tDist * tDist * 0.15);

          const bdx = h.worldPos.x - botEddyX;
          const bdy = h.worldPos.y - botEddyY;
          const bDist = Math.hypot(bdx, bdy) + 0.58;
          const bWeight = 1 / (1 + bDist * bDist * 0.15);

          const eddyX =
            ((-tdy / tDist) * tWeight + (bdy / bDist) * bWeight) * swirlEnvelope;
          const eddyY =
            ((tdx / tDist) * tWeight + (-bdx / bDist) * bWeight) * swirlEnvelope;

          // 2) Individual buoyant drift waves so bots float independently and cross paths smoothly
          const waveX =
            Math.sin(nowSec * 0.62 + py * 1.2 + phase * 0.7) * 0.65 +
            Math.cos(nowSec * 0.96 - pz + phase * 1.1) * 0.36;
          const waveY =
            Math.cos(nowSec * 0.58 + px * 1.2 + phase * 0.85) * 0.65 +
            Math.sin(nowSec * 0.91 + pz - phase * 0.95) * 0.36;
          const waveZ =
            Math.sin(nowSec * 0.68 + px - py + phase * 0.9) * 0.4;

          // 3) Subtle core breath when >6 bots are present so bots pass freely through center without clumping
          let radialX = 0;
          let radialY = 0;
          if (count > 6 && cfg.cozyPull < 1.2) {
            const coreDist = Math.hypot(h.worldPos.x, h.worldPos.y);
            if (coreDist > 0.05 && coreDist < 1.35) {
              const spread = (1 - coreDist / 1.35) * (1 - cfg.cozyPull / 1.2) * 0.12;
              radialX = (h.worldPos.x / coreDist) * spread;
              radialY = (h.worldPos.y / coreDist) * spread;
            }
          }

          const curX = eddyX * 0.9 + waveX * 0.68 + radialX;
          const curY = eddyY * 0.9 + waveY * 0.68 + radialY;
          const curZ = waveZ * 0.44;

          // 4) Calm zero-G cruise envelope (target ~0.55–1.35 u/s: clearly floating & swirling, never frantic)
          const curSpeed = _tmpVel.length();
          const speedGain =
            curSpeed < 0.65
              ? 1.0 + (0.65 - curSpeed) * 0.95
              : curSpeed > 1.45
                ? Math.max(0.14, 1.0 - (curSpeed - 1.45) * 0.65)
                : 1.0;

          _tmpForce.x += curX * effectiveTurbulence * 0.78 * speedGain;
          _tmpForce.y += curY * effectiveTurbulence * 0.78 * speedGain;
          _tmpForce.z += curZ * effectiveTurbulence * 0.44 * speedGain;

          // Natural floating rotation: playful free Z-roll + gentle 3D pitch/yaw sway
          _tmpTorque.x += Math.sin(nowSec * 0.65 + phase * 1.3) * 0.048 * effectiveTurbulence;
          _tmpTorque.y += Math.cos(nowSec * 0.58 + phase * 0.85) * 0.054 * effectiveTurbulence;
          _tmpTorque.z +=
            (swirlEnvelope * 0.032 + Math.sin(nowSec * 0.52 - phase * 1.1) * 0.068) *
            effectiveTurbulence;
        }

        // 3b-2. Cone-bounded face-to-camera guidance:
        // - Completely FREE Z-axis roll so bots tilt, spin, and float at organic angles (never locked upright!)
        // - Free 3D pitch/yaw wobble inside a generous ~50° front cone (_tmpForward.z >= 0.62)
        // - Smooth gentle return torque ONLY if a bot turns past ~50° away, keeping eyes visible without feeling stiff
        {
          _tmpForward.set(0, 0, 1).applyQuaternion(h.worldQuat);
          const fz = _tmpForward.z;
          if (fz < 0.62) {
            _tmpCross.crossVectors(_tmpForward, _worldForward);
            if (fz < 0 && _tmpCross.lengthSq() < 0.06) {
              _tmpCross.y += h.id % 2 === 0 ? 0.85 : -0.85;
            }
            const excess = (0.62 - fz) / 1.62;
            const frontStrength = (0.95 + excess * 3.1) * Math.min(1, excess * 2.2);
            _tmpTorque.x += _tmpCross.x * frontStrength - avInit.x * 0.18;
            _tmpTorque.y += _tmpCross.y * frontStrength - avInit.y * 0.18;
          }
        }

        // 3b-3. Gentle zero-G phone gyro tilt drift (calm snowglobe glide toward tilted edge)
        if (hasTilt) {
          const tiltGain = 1.85;
          _tmpForce.x += tiltX * tiltGain;
          _tmpForce.y += tiltY * tiltGain;
          _tmpTorque.x += -tiltY * 0.02;
          _tmpTorque.y += tiltX * 0.02;
          _tmpTorque.z += -tiltX * 0.016;
        }
      }

      // 3c. Cursor interaction: Click-Drag (direct 1:1 move) vs Hover (push & stir)
      let cursorProximity = 0;

      if (cursor.isDragging && cursor.activity > 0.05) {
        if (cursor.grabbedId === h.id) {
          // Primary grabbed plushie tracks cursor 1:1 respecting grab offset
          _tmpGrabTarget.addVectors(cursor.position, cursor.grabOffset);
          const springK = 28.0;
          const springD = 5.2;
          _tmpForce.x += (_tmpGrabTarget.x - h.worldPos.x) * springK - _tmpVel.x * springD;
          _tmpForce.y += (_tmpGrabTarget.y - h.worldPos.y) * springK - _tmpVel.y * springD;
          _tmpForce.z += (_tmpGrabTarget.z - h.worldPos.z) * (springK * 0.5) - _tmpVel.z * springD;
          cursorProximity = 0.85;
        } else {
          // Nearby plushies softly follow/swirl with the drag motion
          _tmpCursorDelta.subVectors(h.worldPos, cursor.position);
          const distSq =
            _tmpCursorDelta.x * _tmpCursorDelta.x +
            _tmpCursorDelta.y * _tmpCursorDelta.y +
            _tmpCursorDelta.z * _tmpCursorDelta.z * 0.5;
          if (distSq < dragClusterRadiusSq) {
            const dist = Math.sqrt(distSq);
            const falloff = Math.pow(1 - dist / dragClusterRadius, 1.5);
            cursorProximity = falloff * 0.65;
            const dragFollow = cfg.cursorPush * 0.24 * falloff;
            _tmpForce.x += cursor.velocity.x * dragFollow;
            _tmpForce.y += cursor.velocity.y * dragFollow;
          }
        }
      } else if (cursor.activity > 0.01) {
        // Hover push & stir
        _tmpCursorDelta.subVectors(h.worldPos, cursor.position);
        const distSq =
          _tmpCursorDelta.x * _tmpCursorDelta.x +
          _tmpCursorDelta.y * _tmpCursorDelta.y +
          _tmpCursorDelta.z * _tmpCursorDelta.z * 0.55;

        if (distSq < cursorPushRadiusSq) {
          const dist = Math.sqrt(distSq);
          const falloff = Math.pow(1 - dist / cursorPushRadius, 2.1);
          cursorProximity = falloff * cursor.activity;

          const pushGain = cfg.cursorPush * falloff * cursor.activity;
          if (dist > 1e-4) {
            _tmpForce.x += (_tmpCursorDelta.x / dist) * pushGain;
            _tmpForce.y += (_tmpCursorDelta.y / dist) * pushGain;
            _tmpForce.z += (_tmpCursorDelta.z / dist) * pushGain * 0.25;
          }

          // Tangential stir impulse following cursor swipe velocity
          const stirGain = cfg.cursorPush * 0.16 * falloff * cursor.activity;
          _tmpForce.x += cursor.velocity.x * stirGain;
          _tmpForce.y += cursor.velocity.y * stirGain;

          // Subtle rolling torque when stirred
          _tmpTorque.x += -cursor.velocity.y * 0.032 * falloff;
          _tmpTorque.y += cursor.velocity.x * 0.032 * falloff;
          _tmpTorque.z +=
            (_tmpCursorDelta.x * cursor.velocity.y - _tmpCursorDelta.y * cursor.velocity.x) *
            0.016 *
            falloff;
        }
      }

      // Single consolidated WASM impulse + torque call per body per frame
      const massDt = mass * dt;
      h.body.applyImpulse(
        {
          x: _tmpForce.x * massDt,
          y: _tmpForce.y * massDt,
          z: _tmpForce.z * massDt,
        },
        true,
      );
      if (_tmpTorque.x !== 0 || _tmpTorque.y !== 0 || _tmpTorque.z !== 0) {
        h.body.applyTorqueImpulse(
          {
            x: _tmpTorque.x * massDt,
            y: _tmpTorque.y * massDt,
            z: _tmpTorque.z * massDt,
          },
          true,
        );
      }

      // Tunnel-escape containment safeguard (only fires if a body genuinely escapes outside the physical walls)
      const escapeX = container.width * 0.5 + 0.25;
      const escapeY = container.height * 0.5 + 0.25;
      const escapeZ = container.depth * 0.5 + 0.25;
      if (
        Math.abs(h.worldPos.x) > escapeX ||
        Math.abs(h.worldPos.y) > escapeY ||
        Math.abs(h.worldPos.z) > escapeZ
      ) {
        const safeX = container.width * 0.5 - h.visualRadius * 0.65;
        const safeY = container.height * 0.5 - h.visualRadius * 0.65;
        const safeZ = container.depth * 0.5 - h.visualRadius * 0.6;
        h.body.setTranslation(
          {
            x: THREE.MathUtils.clamp(h.worldPos.x, -safeX, safeX),
            y: THREE.MathUtils.clamp(h.worldPos.y, -safeY, safeY),
            z: THREE.MathUtils.clamp(h.worldPos.z, -safeZ, safeZ),
          },
          true,
        );
        h.body.setLinvel(
          {
            x: _tmpVel.x * 0.5,
            y: _tmpVel.y * 0.5,
            z: _tmpVel.z * 0.5,
          },
          true,
        );
      }

      // 3d. Elastic pop-in curve (critically damped under reduced motion)
      const age = Math.max(0, nowSec - h.spawnedAt);
      const popScale =
        age >= 0.95
          ? 1.0
          : reduceMotion
            ? THREE.MathUtils.clamp(1 - Math.exp(-9.5 * age), 0.15, 1.0)
            : THREE.MathUtils.clamp(
                1 - Math.exp(-7.2 * age) * Math.cos(13.8 * age),
                0.01,
                1.22,
              );

      // 3e. Volume-preserving squash & stretch driven by acceleration + cursor pressure
      _tmpAccel.subVectors(_tmpVel, h.prevVel);
      h.prevVel.copy(_tmpVel);

      const impactMag = _tmpAccel.length();
      const speedMag = _tmpVel.length();
      // Deadzone on impactMag eliminates Rapier resting-contact micro-jitter while keeping juicy bounces
      const cleanImpact = Math.max(0, impactMag - 0.26);
      const targetSquash = THREE.MathUtils.clamp(
        (speedMag * 0.036 + cleanImpact * 0.16 + cursorProximity * 0.15) *
          (cfg.squashStretch / 0.22),
        0,
        0.34,
      );

      const springK = 145;
      const springD = 13.5;
      const springAccel = (targetSquash - h.squashAmount) * springK - h.squashVelocity * springD;
      h.squashVelocity += springAccel * dt;
      h.squashAmount = THREE.MathUtils.clamp(
        h.squashAmount + h.squashVelocity * dt,
        -0.18,
        0.34,
      );

      // Exact volume preservation: sx * sy * sz === 1.0 (multiplied by pop-in & Clear deflate)
      const clearMul = clearScaleRef.current;
      const stretchFactor = 1 + h.squashAmount * 0.65;
      const invSqrtStretch = 1 / Math.sqrt(Math.max(0.55, stretchFactor));
      const sy = popScale * clearMul * invSqrtStretch;
      const sx = popScale * clearMul * Math.sqrt(stretchFactor);
      const sz = popScale * clearMul * Math.sqrt(stretchFactor);
      h.visualGroup.scale.set(sx, sy, sz);

      // 3f. Update cursor indentation, dark-mode glow, & rim softness uniforms in mesh-local space
      _tmpLocal
        .subVectors(cursor.position, h.worldPos)
        .applyQuaternion(h.invQuat)
        .multiplyScalar(invMeshScale);
      uniforms.uLocalCursorPos.value.copy(_tmpLocal);
      const hoverGain = cursor.isDragging || cursor.pokePulse > 0.05 ? 1.0 : 0.72;
      uniforms.uCursorActive.value =
        cursor.activity * hoverGain * (1 + cursor.pokePulse * 0.45);
      uniforms.uCursorRadius.value = h.visualRadius * 1.45 * invMeshScale;
      uniforms.uCursorIndent.value = cfg.cursorIndent * invMeshScale;
      uniforms.uNeighborSquish.value = cfg.neighborSquish;
      uniforms.uSquishBevel.value = 0.068 * invMeshScale;
      uniforms.uDarkMode.value = darkFactor;
      // Map the softness/glow tuner (0.7..1.0) smoothly onto restrained rim & SSS glow
      uniforms.uFresnelStrength.value = THREE.MathUtils.clamp(
        0.14 + (1.0 - cfg.jellyOpacity) * 1.35 + 0.14,
        0.12,
        0.65,
      );

      // 3g. Find up to 6 closest touching neighbors for geometric seam flattening
      //     AND smoothly accumulate ALL nearby neighbors into a flicker-free color bounce field!
      let foundCount = 0;
      for (let k = 0; k < MAX_SQUISH_NEIGHBORS; k++) {
        _neighborScratch[k].distSq = Infinity;
        _neighborScratch[k].index = -1;
      }

      _tmpBounceDir.set(0, 0, 0);
      let bounceR = 0;
      let bounceG = 0;
      let bounceB = 0;
      let totalBounceW = 0;
      let absorbX = 0;
      let absorbY = 0;
      let absorbZ = 0;

      for (let j = 0; j < count; j++) {
        if (i === j) continue;
        const other = handles[j];
        const sumR = h.visualRadius + other.visualRadius;
        const dx = other.worldPos.x - h.worldPos.x;
        const dy = other.worldPos.y - h.worldPos.y;
        const dz = other.worldPos.z - h.worldPos.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        // Smooth C2 uncapped color bounce across ALL nearby neighbors (zero 6-slot swap flicker!)
        const bounceCutoff = sumR * 1.65;
        if (distSq < bounceCutoff * bounceCutoff && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const t = 1 - dist / bounceCutoff;
          const w = t * t * (3 - 2 * t);
          const invD = 1 / dist;
          const nx = dx * invD;
          const ny = dy * invD;
          const nz = dz * invD;
          _tmpBounceDir.x += nx * w;
          _tmpBounceDir.y += ny * w;
          _tmpBounceDir.z += nz * w;
          bounceR += other.bounceColor.r * w;
          bounceG += other.bounceColor.g * w;
          bounceB += other.bounceColor.b * w;
          totalBounceW += w;

          // Grok-to-grok pillow shock absorption: cushions only fast impacts (>0.65 u/s) so gentle bumps glide freely
          const cushionRange = sumR * 1.05;
          if (dist < cushionRange) {
            const closing =
              (_tmpVel.x - other.prevVel.x) * nx +
              (_tmpVel.y - other.prevVel.y) * ny +
              (_tmpVel.z - other.prevVel.z) * nz;
            if (closing > 0.65) {
              const overlap = 1 - dist / cushionRange;
              const excess = closing - 0.65;
              const damp = Math.min(excess * 2.4, 3.6) * (0.35 + overlap * 0.65);
              absorbX -= nx * damp;
              absorbY -= ny * damp;
              absorbZ -= nz * damp;
            }
          }
        }

        // Cutoff strictly beyond entryFade (1.24) so deformation is guaranteed 0.0 before entering/leaving array
        const squishThreshold = sumR * 1.245;
        if (distSq < squishThreshold * squishThreshold && distSq > 1e-6) {
          if (foundCount < maxSquishNeighbors) {
            _neighborScratch[foundCount].distSq = distSq;
            _neighborScratch[foundCount].index = j;
            foundCount++;
          } else {
            let maxSlot = 0;
            for (let k = 1; k < maxSquishNeighbors; k++) {
              if (_neighborScratch[k].distSq > _neighborScratch[maxSlot].distSq) {
                maxSlot = k;
              }
            }
            if (distSq < _neighborScratch[maxSlot].distSq) {
              _neighborScratch[maxSlot].distSq = distSq;
              _neighborScratch[maxSlot].index = j;
            }
          }
        }
      }

      if (absorbX !== 0 || absorbY !== 0 || absorbZ !== 0) {
        h.body.applyImpulse(
          {
            x: absorbX * mass * dt,
            y: absorbY * mass * dt,
            z: absorbZ * mass * dt,
          },
          true,
        );
      }

      uniforms.uNeighborCount.value = foundCount;
      for (let k = 0; k < foundCount; k++) {
        const other = handles[_neighborScratch[k].index];
        const dist = Math.sqrt(_neighborScratch[k].distSq);
        _tmpDir
          .subVectors(other.worldPos, h.worldPos)
          .divideScalar(dist)
          .applyQuaternion(h.invQuat)
          .normalize();

        const ratio = h.visualRadius / (h.visualRadius + other.visualRadius);
        const planeDist = dist * ratio * invMeshScale;
        uniforms.uLocalNeighbors.value[k].set(_tmpDir.x, _tmpDir.y, _tmpDir.z, planeDist);
      }
      computeFaceSquishOffset(uniforms, uniforms.uFaceOffset.value);

      // Temporally smooth bounce direction, color, and strength so highlights NEVER jump or flicker
      const bounceLerp = 1 - Math.exp(-5.5 * dt);
      if (totalBounceW > 1e-4) {
        _tmpBounceColor.setRGB(
          bounceR / totalBounceW,
          bounceG / totalBounceW,
          bounceB / totalBounceW,
        );
        if (_tmpBounceDir.lengthSq() > 1e-5) {
          _tmpBounceDir.normalize();
          uniforms.uBounceDir.value.lerp(_tmpBounceDir, bounceLerp);
        }
        uniforms.uBounceColor.value.lerp(_tmpBounceColor, bounceLerp);
        const targetStrength = THREE.MathUtils.clamp(totalBounceW * 0.42, 0, 1);
        uniforms.uBounceStrength.value = THREE.MathUtils.lerp(
          uniforms.uBounceStrength.value,
          targetStrength,
          bounceLerp,
        );
      } else {
        uniforms.uBounceStrength.value = THREE.MathUtils.lerp(
          uniforms.uBounceStrength.value,
          0,
          bounceLerp,
        );
      }

      // 3h. Reactive 3D Expressions (11 shapes) + Varied Floating Moods + Organic Blink
      const rig = h.expressionRigRef.current;
      if (rig) {
        const angSpeed = Math.hypot(avInit.x, avInit.y, avInit.z);
        const isGrabbed = cursor.isDragging && cursor.grabbedId === h.id;
        // Direct close poke vs gentle petting hover
        const isPoked = cursor.activity > 0.25 && cursorProximity > 0.56;
        const isPetted = cursor.activity > 0.25 && cursorProximity > 0.24 && !isPoked;

        // Gently cycle each bot's ambient floating mood every 4.5..10.5s for rich character variety
        if (nowSec >= h.nextIdleMoodAt) {
          const r = Math.random();
          if (r < 0.28) {
            h.idleExpr = 'neutral';
          } else if (r < 0.45) {
            h.idleExpr = 'happy';
          } else if (r < 0.58) {
            h.idleExpr = 'wink';
          } else if (r < 0.69) {
            h.idleExpr = 'heart';
          } else if (r < 0.79) {
            h.idleExpr = 'sparkle';
          } else if (r < 0.88) {
            h.idleExpr = 'sleepy';
          } else if (r < 0.94) {
            h.idleExpr = 'fierce';
          } else {
            h.idleExpr = 'surprised';
          }
          h.nextIdleMoodAt = nowSec + 4.5 + Math.random() * 6.0;
        }

        let desiredExpr: GrokExpression = h.currentExpr;
        let holdDur = 0;

        if (isSoloHero && !isGrabbed && !isPoked) {
          // Starter hero bot keeps its iconic blinking two-eye look while levitating & glancing around
          desiredExpr = 'neutral';
        } else if (age < 0.52) {
          // Big starry or wide-eyed pop-in reaction
          desiredExpr = h.id % 2 === 0 ? 'sparkle' : 'surprised';
          holdDur = 0.35;
        } else if (isGrabbed) {
          // Squeezed > < or cheeky fierce when picked up
          desiredExpr = h.id % 3 === 0 ? 'fierce' : 'squish';
          holdDur = 0.28;
        } else if (isPoked) {
          desiredExpr = 'squish';
          holdDur = 0.25;
        } else if (angSpeed > 3.6) {
          // Big hypnotic @ @ spirals (or X X dizzy) when spinning fast
          desiredExpr = h.id % 3 === 0 ? 'dizzy' : 'spiral';
          holdDur = 0.9;
        } else if (impactMag > 2.2) {
          // Feisty fierce or dizzy X X after a strong bump / tap spread
          desiredExpr = h.id % 2 === 0 ? 'fierce' : 'dizzy';
          holdDur = 0.7;
        } else if (speedMag > 2.6) {
          // Wide O O or sparkle when flung fast across the cavity
          desiredExpr = h.id % 3 === 0 ? 'sparkle' : 'surprised';
          holdDur = 0.45;
        } else if (isPetted && nowSec >= h.exprHoldUntil) {
          // Gentle hover petting turns bots into big hearts or happy arcs
          desiredExpr = h.id % 2 === 0 ? 'heart' : 'happy';
          holdDur = 0.45;
        } else if (nowSec >= h.exprHoldUntil) {
          desiredExpr = h.idleExpr;
        }

        const isUrgent =
          isSoloHero ||
          isGrabbed ||
          isPoked ||
          desiredExpr === 'dizzy' ||
          desiredExpr === 'spiral' ||
          (desiredExpr === 'fierce' && impactMag > 2.2) ||
          ((desiredExpr === 'surprised' || desiredExpr === 'sparkle') &&
            (age < 0.52 || speedMag > 2.6));

        if (desiredExpr !== h.currentExpr && (isUrgent || nowSec >= h.exprHoldUntil)) {
          h.currentExpr = desiredExpr;
          // Elastic spring-pop kick on every expression swap (critically damped under reduced motion)
          h.exprPopScale = reduceMotion ? 0.94 : 0.74;
          h.exprPopVel = reduceMotion ? 0 : 4.2;
          if (holdDur > 0) {
            h.exprHoldUntil = Math.max(h.exprHoldUntil, nowSec + holdDur);
          }
        }

        // Integrate damped spring for expression swap pop (0.74 -> 1.09 -> 1.0 over ~160ms)
        const popK = reduceMotion ? 160 : 260;
        const popD = reduceMotion ? 26 : 17.5;
        const popAcc = (1.0 - h.exprPopScale) * popK - h.exprPopVel * popD;
        h.exprPopVel += popAcc * dt;
        h.exprPopScale = THREE.MathUtils.clamp(h.exprPopScale + h.exprPopVel * dt, 0.5, 1.25);

        const activeExpr = h.currentExpr;
        if (rig.neutral) rig.neutral.visible = activeExpr === 'neutral';
        if (rig.squish) rig.squish.visible = activeExpr === 'squish';
        if (rig.surprised) rig.surprised.visible = activeExpr === 'surprised';
        if (rig.dizzy) rig.dizzy.visible = activeExpr === 'dizzy';
        if (rig.sleepy) rig.sleepy.visible = activeExpr === 'sleepy';
        if (rig.happy) rig.happy.visible = activeExpr === 'happy';
        if (rig.heart) rig.heart.visible = activeExpr === 'heart';
        if (rig.sparkle) rig.sparkle.visible = activeExpr === 'sparkle';
        if (rig.spiral) rig.spiral.visible = activeExpr === 'spiral';
        if (rig.fierce) rig.fierce.visible = activeExpr === 'fierce';
        if (rig.wink) rig.wink.visible = activeExpr === 'wink';

        // Living expression-specific micro-motion (paused under prefers-reduced-motion)
        let exprSX = h.exprPopScale;
        let exprSY = h.exprPopScale;
        let spinRad = 0;
        let spinCenterX = 0;

        if (!reduceMotion) {
          const tPhase = nowSec + h.id * 0.91;
          switch (activeExpr) {
            case 'heart': {
              // Double-beat warm heartbeat pulse
              const beat =
                Math.pow(Math.max(0, Math.sin(tPhase * 4.4)), 4) * 0.095 +
                Math.pow(Math.max(0, Math.sin(tPhase * 4.4 - 0.65)), 6) * 0.05;
              exprSX *= 1 + beat;
              exprSY *= 1 + beat;
              break;
            }
            case 'sparkle': {
              // Crisp star twinkle pulse
              const tw = Math.sin(tPhase * 7.2) * 0.085;
              exprSX *= 1 + tw;
              exprSY *= 1 - tw * 0.45 + 0.03;
              break;
            }
            case 'spiral': {
              // Continuous dual counter-rotating hypnotic spirals
              spinRad = tPhase * 4.8;
              spinCenterX = rig.eyeHalfOffset;
              break;
            }
            case 'sleepy': {
              // Slow cozy breathing droop
              const breath = Math.sin(tPhase * 1.9) * 0.08;
              exprSX *= 1 + breath * 0.35;
              exprSY *= 1 - breath;
              break;
            }
            case 'happy':
            case 'wink': {
              // Gentle joyful bob
              const joy = Math.sin(tPhase * 4.2) * 0.04;
              exprSX *= 1 - joy * 0.4;
              exprSY *= 1 + joy;
              break;
            }
            case 'fierce':
            case 'squish': {
              // Subtle high-energy tension micro-pulse
              const tense = Math.sin(tPhase * 11.5) * 0.025;
              exprSX *= 1 + tense;
              exprSY *= 1 - tense;
              break;
            }
            default:
              break;
          }
        }
        uniforms.uEyeAnim.value.set(exprSX, exprSY, spinRad, spinCenterX);

        // Subtle cursor eye gaze (or curious look-around eye lead for the solo starter hero bot)
        const gazeEligible =
          !reduceMotion &&
          cursor.activity > 0.05 &&
          (activeExpr === 'neutral' ||
            activeExpr === 'happy' ||
            activeExpr === 'heart' ||
            activeExpr === 'wink' ||
            activeExpr === 'surprised' ||
            activeExpr === 'sparkle');
        let targetGazeX = 0;
        let targetGazeY = 0;
        if (gazeEligible) {
          const distToCursor = _tmpLocal.length();
          if (distToCursor < 5.2 && distToCursor > 0.01) {
            const gazeWeight = THREE.MathUtils.clamp(1 - distToCursor / 5.2, 0, 1) * cursor.activity;
            targetGazeX = THREE.MathUtils.clamp((_tmpLocal.x / distToCursor) * 0.034 * gazeWeight, -0.034, 0.034);
            targetGazeY = THREE.MathUtils.clamp((_tmpLocal.y / distToCursor) * 0.026 * gazeWeight, -0.026, 0.026);
          }
        } else if (isSoloHero && !reduceMotion && activeExpr === 'neutral') {
          const glanceWave =
            Math.sin(nowSec * 0.85) * 0.72 + Math.sin(nowSec * 1.7 + 0.6) * 0.28;
          targetGazeX = Math.tanh(glanceWave * 1.75) * 0.038;
          targetGazeY = Math.sin(nowSec * 0.58 + 1.2) * 0.022;
        }
        const gazeLerp = 1 - Math.exp(-10 * dt);
        h.eyeGazeX = THREE.MathUtils.lerp(h.eyeGazeX, targetGazeX, gazeLerp);
        h.eyeGazeY = THREE.MathUtils.lerp(h.eyeGazeY, targetGazeY, gazeLerp);
        uniforms.uEyeGaze.value.set(h.eyeGazeX, h.eyeGazeY);

        // Asymmetric organic blinking on Eyes_Neutral (fast 35% close, smooth 65% ease-out reopen)
        if (rig.neutral && rig.blinkIndex >= 0 && rig.neutral.morphTargetInfluences) {
          if (activeExpr !== 'neutral') {
            // Cleanly reset interrupted blink so returning to neutral never flashes half-closed
            h.blinkStart = -1;
            rig.neutral.morphTargetInfluences[rig.blinkIndex] = 0;
          } else {
            const blinkDur = 0.17;
            if (h.blinkStart < 0 && nowSec >= h.nextBlinkAt) {
              h.blinkStart = nowSec;
            }
            if (h.blinkStart >= 0) {
              const elapsed = nowSec - h.blinkStart;
              if (elapsed >= blinkDur) {
                rig.neutral.morphTargetInfluences[rig.blinkIndex] = 0;
                h.blinkStart = -1;
                const quickDouble = Math.sin(h.id * 12.9898 + nowSec * 4.1) > 0.82;
                h.nextBlinkAt = nowSec + (quickDouble ? 0.22 : 2.4 + Math.random() * 3.4);
              } else {
                const u = elapsed / blinkDur;
                const blinkVal =
                  u < 0.35
                    ? 1 - Math.pow(1 - u / 0.35, 2)
                    : Math.pow(1 - (u - 0.35) / 0.65, 1.85);
                rig.neutral.morphTargetInfluences[rig.blinkIndex] = blinkVal;
              }
            } else {
              rig.neutral.morphTargetInfluences[rig.blinkIndex] = 0;
            }
          }
        }
      }
    }
  });

  return (
    <>
      <color ref={bgRef} attach="background" args={[darkMode ? '#090a10' : backgroundColor]} />
      <ResponsiveCameraRig
        container={container}
        edgeToEdgeMobile={edgeToEdgeMobile}
        onBoundsProject={onBoundsProject}
      />

      {/* Subtle radial glow backdrop behind the cluster in Dark Mode (hidden in Light Mode to save full-screen fillrate) */}
      <mesh ref={auraMeshRef} visible={false} position={[0, -0.1, -1.75]} renderOrder={-1}>
        <planeGeometry args={[container.width * 2.2, container.height * 2.0]} />
        <shaderMaterial
          ref={auraMatRef}
          vertexShader={DARK_AURA_VERT}
          fragmentShader={DARK_AURA_FRAG}
          uniforms={auraInitialUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Invisible portrait hover, click-drag & tap interaction plane */}
      <mesh
        position={[0, 0, container.depth * 0.28]}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        <planeGeometry args={[container.width, container.height]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Zero-G Rapier physics world (frame-locked vary step: zero multi-substep spiral & zero squish phase jitter) */}
      <Physics
        gravity={[0, config.gravity, 0]}
        timeStep="vary"
        numSolverIterations={edgeToEdgeMobile ? 3 : 4}
      >
        <ContainerWalls
          key={`${container.width.toFixed(2)}-${container.height.toFixed(2)}`}
          container={container}
        />
        {plushies.map((instance) => (
          <PlushieBody
            key={instance.id}
            instance={instance}
            definition={getPlushieById(registry, instance.definitionId)}
            config={config}
            registerHandle={registerHandle}
            unregisterHandle={unregisterHandle}
            onVisualReady={handleVisualReady}
          />
        ))}
      </Physics>
    </>
  );
}
