import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import clsx from 'clsx';
import {
  DEFAULT_BACKGROUND,
  DEFAULT_CONTAINER,
  DEFAULT_MAX_PLUSHIES,
  DEFAULT_PHYSICS_SQUISH_CONFIG,
} from '../config';
import { DEFAULT_PLUSHIE_REGISTRY, pickWeightedPlushie } from '../registry';
import type {
  ContainerDimensions,
  PhysicsSquishConfig,
  PlushieDefinition,
  PlushieInstance,
  PlushiePitProps,
} from '../types';
import { FloatingDock } from './FloatingDock';
import {
  PlushieScene,
  type GyroTiltState,
  type ProjectedCavityBounds,
} from './PlushieScene';
import '../styles/plushie-pit.css';

interface TapRipple {
  id: number;
  x: number;
  y: number;
}

type IntroPhase = 'loading' | 'playing' | 'done';

const HERO_GROK_ID = 'grok-orb-indigo';

function createHeroPlushie(registry: PlushieDefinition[], id: number): PlushieInstance {
  const heroDef = registry.find((d) => d.id === HERO_GROK_ID) ?? registry[0];
  return {
    id,
    definitionId: heroDef.id,
    spawnPosition: [0, 0.14, 0.14],
    spawnRotation: [0, 0, 0],
    spawnVelocity: [0, 0, 0],
    scaleJitter: 1.06,
    spawnedAt: performance.now() * 0.001,
  };
}

/**
 * Self-contained interactive 3D pillowy plushies sandbox.
 * Designed to run standalone or drop directly into an infinite-canvas portfolio.
 */
export function PlushiePit({
  maxCount = DEFAULT_MAX_PLUSHIES,
  container = DEFAULT_CONTAINER,
  registry = DEFAULT_PLUSHIE_REGISTRY,
  initialConfig,
  showControls = true,
  backgroundColor = DEFAULT_BACKGROUND,
  syncPageTheme = false,
  onCountChange,
  className,
  style,
}: PlushiePitProps) {
  // Defensive boundary clamps so invalid external props never crash or freeze the simulation
  const safeMaxCount = Math.max(1, Math.min(96, Math.round(Number.isFinite(maxCount) ? maxCount : DEFAULT_MAX_PLUSHIES)));
  const safeRegistry = registry.length > 0 ? registry : DEFAULT_PLUSHIE_REGISTRY;
  const baseContainer = useMemo<ContainerDimensions>(
    () => ({
      width: Math.max(1.8, Number.isFinite(container.width) ? container.width : DEFAULT_CONTAINER.width),
      height: Math.max(1.8, Number.isFinite(container.height) ? container.height : DEFAULT_CONTAINER.height),
      depth: Math.max(0.9, Number.isFinite(container.depth) ? container.depth : DEFAULT_CONTAINER.depth),
    }),
    [container.width, container.height, container.depth],
  );

  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setViewport((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const isCoarsePointer =
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

  // On standalone mobile phones, expand the invisible 3D bounding box to hug the phone's screen edges
  const isMobilePhone =
    syncPageTheme &&
    (viewport.w <= 600 || (isCoarsePointer && viewport.h <= 520));

  const safeContainer = useMemo<ContainerDimensions>(() => {
    if (!isMobilePhone) return baseContainer;
    if (viewport.w < viewport.h) {
      // Portrait phone: keep 5.4 world width (~5 bots across) and match usable screen height above dock
      const usableH = Math.max(260, viewport.h - 122);
      const mobileH = THREE.MathUtils.clamp(
        baseContainer.width * (usableH / Math.max(240, viewport.w)),
        6.0,
        10.4,
      );
      return {
        width: baseContainer.width,
        height: Number(mobileH.toFixed(2)),
        depth: baseContainer.depth,
      };
    }
    // Landscape phone: expand width to match the wide screen while keeping dock clearance
    const usableH = Math.max(220, viewport.h - 72);
    const mobileH = 4.9;
    const mobileW = THREE.MathUtils.clamp(
      mobileH * (viewport.w / usableH),
      6.2,
      11.0,
    );
    return {
      width: Number(mobileW.toFixed(2)),
      height: mobileH,
      depth: baseContainer.depth,
    };
  }, [isMobilePhone, viewport.w, viewport.h, baseContainer]);

  const config = useMemo<PhysicsSquishConfig>(
    () => ({
      ...DEFAULT_PHYSICS_SQUISH_CONFIG,
      ...initialConfig,
    }),
    [initialConfig],
  );

  const frameMaskId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tiltRef = useRef<GyroTiltState>({ active: false, x: 0, y: 0 });
  const gyroBaseBetaRef = useRef<number | null>(null);
  const [plushies, setPlushies] = useState<PlushieInstance[]>(() => [
    createHeroPlushie(safeRegistry, 1),
  ]);
  const [autoFilling, setAutoFilling] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [ripples, setRipples] = useState<TapRipple[]>([]);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 470, h: 557 });
  const [introPhase, setIntroPhase] = useState<IntroPhase>(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'done'
      : 'loading',
  );

  // Capability-gated Fullscreen API support (touch phones like Android Chrome only; hidden on desktop & embedded)
  const canFullscreen =
    syncPageTheme &&
    typeof document !== 'undefined' &&
    isCoarsePointer &&
    Boolean(document.fullscreenEnabled);

  // Capability-gated phone gyro/tilt support (touch devices with DeviceOrientationEvent; hidden on desktop)
  const canGyro =
    syncPageTheme &&
    typeof window !== 'undefined' &&
    isCoarsePointer &&
    'DeviceOrientationEvent' in window;

  useEffect(() => {
    if (!canFullscreen) return;
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [canFullscreen]);

  const handleToggleFullscreen = useCallback(() => {
    if (!canFullscreen) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      const target = rootRef.current ?? document.documentElement;
      target.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
        target.requestFullscreen().catch(() => {});
      });
    }
  }, [canFullscreen]);

  // Listen to device orientation when gyro is enabled (auto-calibrated to user's comfortable hold angle)
  useEffect(() => {
    const tilt = tiltRef.current;
    if (!gyroEnabled) {
      tilt.active = false;
      tilt.x = 0;
      tilt.y = 0;
      gyroBaseBetaRef.current = null;
      return;
    }

    tilt.active = true;
    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.beta !== 'number' || typeof ev.gamma !== 'number') return;

      if (gyroBaseBetaRef.current === null) {
        gyroBaseBetaRef.current = THREE.MathUtils.clamp(ev.beta, 12, 72);
      }

      const relGamma = THREE.MathUtils.clamp(ev.gamma / 45, -1, 1);
      const relBeta = THREE.MathUtils.clamp((ev.beta - gyroBaseBetaRef.current) / 45, -1, 1);

      // Rotate tilt vector to match current screen orientation (portrait vs landscape)
      const angle = window.screen.orientation?.angle ?? 0;
      let tx = relGamma;
      let ty = -relBeta;
      if (angle === 90) {
        tx = relBeta;
        ty = relGamma;
      } else if (angle === 270 || angle === -90) {
        tx = -relBeta;
        ty = -relGamma;
      } else if (angle === 180) {
        tx = -relGamma;
        ty = relBeta;
      }

      // Soft radial deadzone + gentle quadratic ease so small tilts feel calm & buoyant
      const mag = Math.hypot(tx, ty);
      if (mag < 0.09) {
        tilt.x = 0;
        tilt.y = 0;
      } else {
        const linear = Math.min(1, (mag - 0.09) / 0.91);
        const eased = linear * (0.45 + 0.55 * linear);
        tilt.x = (tx / mag) * eased;
        tilt.y = (ty / mag) * eased;
      }
    };

    window.addEventListener('deviceorientation', onOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      tilt.active = false;
      tilt.x = 0;
      tilt.y = 0;
    };
  }, [gyroEnabled]);

  const handleToggleGyro = useCallback(async () => {
    if (!canGyro) return;
    if (gyroEnabled) {
      setGyroEnabled(false);
      return;
    }

    // iOS 13+ Safari / Standalone PWA requires explicit permission inside a user tap
    const DevOrient = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof DevOrient.requestPermission === 'function') {
      try {
        const res = await DevOrient.requestPermission();
        if (res === 'granted') {
          gyroBaseBetaRef.current = null;
          setGyroEnabled(true);
        }
      } catch {
        // User dismissed or motion access denied in iOS Settings
      }
    } else {
      gyroBaseBetaRef.current = null;
      setGyroEnabled(true);
    }
  }, [canGyro, gyroEnabled]);

  const nextIdRef = useRef(2);
  const nextRippleIdRef = useRef(1);
  const clearTimerRef = useRef<number | null>(null);
  const lastDefinitionIdRef = useRef<string | undefined>(HERO_GROK_ID);

  const showStarterCue = plushies.length <= 1 && !clearing;
  const isFull = plushies.length >= safeMaxCount;
  const activeAutoFill = autoFilling && !isFull && !clearing;
  // Survives mid-flight interruption: spawning or auto-filling immediately finishes the intro
  const effectiveIntroPhase: IntroPhase =
    plushies.length > 1 || activeAutoFill ? 'done' : introPhase;

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  // Fallback safeguard so intro always starts even if WebGL mount is delayed
  useEffect(() => {
    if (introPhase === 'loading') {
      const t = window.setTimeout(() => {
        setIntroPhase((p) => (p === 'loading' ? 'playing' : p));
      }, 2500);
      return () => window.clearTimeout(t);
    }
    if (introPhase === 'playing') {
      const t = window.setTimeout(() => {
        setIntroPhase('done');
      }, 1720);
      return () => window.clearTimeout(t);
    }
  }, [introPhase]);

  const handleHeroReady = useCallback(() => {
    setIntroPhase((p) => (p === 'loading' ? 'playing' : p));
  }, []);

  // Notify parent when count changes
  useEffect(() => {
    onCountChange?.(plushies.length, safeMaxCount);
  }, [plushies.length, safeMaxCount, onCountChange]);

  const spawnAt = useCallback(
    (x: number, y: number, z?: number) => {
      if (clearing) return;
      setPlushies((prev) => {
        if (prev.length >= safeMaxCount) return prev;
        const def = pickWeightedPlushie(safeRegistry, lastDefinitionIdRef.current);
        lastDefinitionIdRef.current = def.id;

        const spawnZ =
          z ?? (Math.random() - 0.5) * Math.max(0.25, safeContainer.depth * 0.45);
        const instance: PlushieInstance = {
          id: nextIdRef.current++,
          definitionId: def.id,
          spawnPosition: [x, y, spawnZ],
          spawnRotation: [
            (Math.random() - 0.5) * 0.45,
            (Math.random() - 0.5) * 0.5,
            (Math.random() - 0.5) * 1.4,
          ],
          spawnVelocity: [
            (Math.random() - 0.5) * 0.65,
            (Math.random() - 0.5) * 0.65,
            (Math.random() - 0.5) * 0.22,
          ],
          scaleJitter: 0.92 + Math.random() * 0.16,
          spawnedAt: performance.now() * 0.001,
        };
        return [...prev, instance];
      });
    },
    [clearing, safeContainer.depth, safeMaxCount, safeRegistry],
  );

  // Same-frame visual ripple ring at tap location (cleaned up via CSS onAnimationEnd)
  const handleTapRipple = useCallback((clientX: number, clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const id = nextRippleIdRef.current++;
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    setRipples((prev) => [...prev.slice(-3), { id, x, y }]);
  }, []);

  const handleRippleEnd = useCallback((id: number) => {
    setRipples((prev) => prev.filter((r) => r.id !== id));
  }, []);

  // Smooth Auto-Fill streamer across the portrait cavity
  useEffect(() => {
    if (!activeAutoFill) return;

    const spanX = Math.max(0.25, safeContainer.width - 1.25);
    const spanY = Math.max(0.25, safeContainer.height - 1.3);

    const timer = window.setInterval(() => {
      const spreadX = (Math.random() - 0.5) * spanX;
      const spreadY = (Math.random() - 0.5) * spanY;
      spawnAt(spreadX, spreadY);
    }, 68);

    return () => window.clearInterval(timer);
  }, [activeAutoFill, safeContainer.height, safeContainer.width, spawnAt]);

  const handleToggleAutoFill = useCallback(() => {
    if (isFull || clearing) {
      setAutoFilling(false);
      return;
    }
    setAutoFilling((prev) => !prev);
  }, [isFull, clearing]);

  // Tactile 135ms organic deflate before resetting back to the single hero Grok Bot
  const handleClear = useCallback(() => {
    setAutoFilling(false);
    if (plushies.length <= 1) return;

    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
    }

    const resetToHero = () => {
      lastDefinitionIdRef.current = HERO_GROK_ID;
      setPlushies([createHeroPlushie(safeRegistry, nextIdRef.current++)]);
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setClearing(false);
      resetToHero();
      return;
    }

    setClearing(true);
    clearTimerRef.current = window.setTimeout(() => {
      resetToHero();
      setClearing(false);
      clearTimerRef.current = null;
    }, 135);
  }, [plushies.length, safeRegistry]);

  const handleToggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  // Project exact 3D invisible bounding-box dimensions into CSS vars & SVG viewBox
  const handleBoundsProject = useCallback((bounds: ProjectedCavityBounds) => {
    const el = rootRef.current;
    if (el) {
      el.style.setProperty('--plushie-cavity-w', `${bounds.width.toFixed(1)}px`);
      el.style.setProperty('--plushie-cavity-h', `${bounds.height.toFixed(1)}px`);
      el.style.setProperty('--plushie-cavity-cy', `${bounds.centerYOffset.toFixed(1)}px`);
    }
    const w = Math.max(40, Math.round(bounds.width));
    const h = Math.max(40, Math.round(bounds.height));
    setFrameSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
  }, []);

  // Sync page chrome / mobile theme-color only when explicitly opted in (standalone page)
  useEffect(() => {
    if (!syncPageTheme) return;
    const bg = darkMode ? '#090a10' : backgroundColor;
    document.body.style.backgroundColor = bg;
    document.documentElement.style.backgroundColor = bg;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', bg);
  }, [syncPageTheme, darkMode, backgroundColor]);

  const canvasDpr = useMemo<[number, number]>(() => [1, 1.5], []);

  return (
    <div
      ref={rootRef}
      data-theme={darkMode ? 'dark' : 'light'}
      data-intro={effectiveIntroPhase}
      className={clsx('plushie-pit-root', className)}
      style={{ backgroundColor: darkMode ? '#090a10' : backgroundColor, ...style }}
    >
      <div className="plushie-pit-canvas-wrap">
        <Canvas
          dpr={canvasDpr}
          camera={{ position: [0, -0.32, 12.6], fov: 34, near: 0.1, far: 50 }}
          gl={{
            antialias: !isCoarsePointer,
            stencil: false,
            powerPreference: 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.04,
          }}
        >
          <Suspense fallback={null}>
            <PlushieScene
              container={safeContainer}
              registry={safeRegistry}
              plushies={plushies}
              maxCount={safeMaxCount}
              config={config}
              backgroundColor={backgroundColor}
              darkMode={darkMode}
              clearing={clearing}
              edgeToEdgeMobile={isMobilePhone}
              tiltRef={tiltRef}
              onSpawnAt={spawnAt}
              onTapRipple={handleTapRipple}
              onBoundsProject={handleBoundsProject}
              onHeroReady={handleHeroReady}
            />
          </Suspense>
        </Canvas>
      </div>

      {/* Same-frame expanding hairline ripple on tap-to-spread */}
      <div className="plushie-ripple-layer" aria-hidden="true">
        {ripples.map((r) => (
          <span
            key={r.id}
            className="plushie-tap-ripple"
            style={{ left: `${r.x}px`, top: `${r.y}px` }}
            onAnimationEnd={() => handleRippleEnd(r.id)}
          />
        ))}
      </div>

      {/* Soft progressive bottom edge fade on mobile matching the top status-bar fade */}
      {isMobilePhone && <div className="plushie-bottom-fade" aria-hidden="true" />}

      {/* Subtle starter gallery cue (desktop shows exact projected dotted box; mobile stays clean edge-to-edge) */}
      <div
        className={clsx('plushie-empty-cue', showStarterCue && 'is-visible')}
        aria-hidden={!showStarterCue}
      >
        <div className="plushie-empty-frame">
          {!isMobilePhone && (
            <svg
              className="plushie-empty-frame-svg"
              viewBox={`0 0 ${frameSize.w} ${frameSize.h}`}
              width="100%"
              height="100%"
              aria-hidden="true"
            >
              <defs>
                <mask id={frameMaskId}>
                  <rect
                    x={1}
                    y={1}
                    width={Math.max(2, frameSize.w - 2)}
                    height={Math.max(2, frameSize.h - 2)}
                    rx={32}
                    ry={32}
                    fill="none"
                    stroke="white"
                    strokeWidth={4}
                    pathLength={1}
                    className="plushie-frame-draw-mask"
                  />
                </mask>
              </defs>
              <rect
                x={1}
                y={1}
                width={Math.max(2, frameSize.w - 2)}
                height={Math.max(2, frameSize.h - 2)}
                rx={32}
                ry={32}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeDasharray="5 5"
                strokeLinecap="round"
                mask={`url(#${frameMaskId})`}
                className="plushie-frame-stroke"
              />
            </svg>
          )}
          <p className="plushie-empty-text">
            <span className="plushie-cue-hover">Hover to spawn more bots</span>
            <span className="plushie-cue-touch">Tap or drag to spawn more bots</span>
          </p>
        </div>
      </div>

      {showControls && (
        <FloatingDock
          count={plushies.length}
          maxCount={safeMaxCount}
          autoFilling={activeAutoFill}
          darkMode={darkMode}
          canGyro={canGyro}
          gyroEnabled={gyroEnabled}
          canFullscreen={canFullscreen}
          isFullscreen={isFullscreen}
          onToggleAutoFill={handleToggleAutoFill}
          onToggleDarkMode={handleToggleDarkMode}
          onToggleGyro={handleToggleGyro}
          onToggleFullscreen={handleToggleFullscreen}
          onClear={handleClear}
        />
      )}
    </div>
  );
}
