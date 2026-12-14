import {
  Component,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { BallCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import {
  getConformedExpressionGeometry,
  type ExtraGrokExpression,
} from '../geometry/expressions';
import { getSuperellipsoidGeometry } from '../geometry/superellipsoid';
import {
  createRigidEyeMaterial,
  createSquishUniforms,
  createToonSquishMaterial,
  type SquishUniforms,
} from '../materials/squishMaterial';
import type {
  GlbModelSource,
  GrokExpression,
  PhysicsSquishConfig,
  PlushieDefinition,
  PlushieInstance,
  PlushieMaterialPreset,
} from '../types';

export interface ExpressionRig {
  neutral?: THREE.Mesh;
  squish?: THREE.Mesh;
  surprised?: THREE.Mesh;
  dizzy?: THREE.Mesh;
  sleepy?: THREE.Mesh;
  happy?: THREE.Mesh;
  heart?: THREE.Mesh;
  sparkle?: THREE.Mesh;
  spiral?: THREE.Mesh;
  fierce?: THREE.Mesh;
  wink?: THREE.Mesh;
  blinkIndex: number;
  /** Half-distance between left and right eyes in mesh-local space for per-eye spiral spin. */
  eyeHalfOffset: number;
}

const EXTRA_EXPRESSIONS: ExtraGrokExpression[] = [
  'happy',
  'heart',
  'sparkle',
  'spiral',
  'fierce',
  'wink',
];

export interface PlushieRuntimeHandle {
  id: number;
  body: RapierRigidBody;
  visualGroup: THREE.Group;
  squishUniforms: SquishUniforms;
  /** Bright luminous color this bot bounces onto neighboring Grok Bots. */
  bounceColor: THREE.Color;
  /** Scale factor between visualGroup space and mesh vertex space (visualRadius for unit-radius GLBs, 1.0 for procedural). */
  /** Cached immutable Rapier rigid-body mass (avoids per-frame WASM calls). */
  cachedMass: number;
  meshScale: number;
  visualRadius: number;
  spawnedAt: number;
  /** Reactive 3D expression rig populated when GLB mounts (mutable ref container). */
  expressionRigRef: { current: ExpressionRig | null };
  currentExpr: GrokExpression;
  /** Ambient resting expression cycled gently while peacefully floating. */
  idleExpr: GrokExpression;
  nextIdleMoodAt: number;
  exprHoldUntil: number;
  /** Elastic spring pop when swapping expressions (0.74 -> 1.09 -> 1.0). */
  exprPopScale: number;
  exprPopVel: number;
  /** Smooth local XY cursor gaze offset. */
  eyeGazeX: number;
  eyeGazeY: number;
  nextBlinkAt: number;
  blinkStart: number;
  /** Reusable per-plushie scratch state (zero GC pressure in useFrame). */
  worldPos: THREE.Vector3;
  worldQuat: THREE.Quaternion;
  invQuat: THREE.Quaternion;
  prevVel: THREE.Vector3;
  squashAmount: number;
  squashVelocity: number;
  squashAxis: THREE.Vector3;
}

interface PlushieBodyProps {
  instance: PlushieInstance;
  definition: PlushieDefinition;
  config: PhysicsSquishConfig;
  registerHandle: (id: number, handle: PlushieRuntimeHandle) => void;
  unregisterHandle: (id: number) => void;
  onVisualReady?: () => void;
}

class GlbErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function FallbackPlushieMesh({
  radius,
  preset,
  squishUniforms,
}: {
  radius: number;
  preset: PlushieMaterialPreset;
  squishUniforms: SquishUniforms;
}) {
  const geo = useMemo(
    () =>
      getSuperellipsoidGeometry(
        { type: 'superellipsoid', segments: 12, exponent: 3.1, aspect: [1, 1, 0.92] },
        radius,
      ),
    [radius],
  );
  const mat = useMemo(
    () => createToonSquishMaterial(preset, squishUniforms),
    [preset, squishUniforms],
  );

  useEffect(() => {
    return () => {
      mat.dispose();
    };
  }, [mat]);

  return <mesh geometry={geo} material={mat} />;
}

function pickInitialIdleMood(id: number): GrokExpression {
  // Expressive, varied character-sheet baseline across the floating cluster
  const r = ((id * 37 + 13) % 100) / 100;
  if (r < 0.30) return 'neutral';
  if (r < 0.46) return 'happy';
  if (r < 0.58) return 'wink';
  if (r < 0.69) return 'heart';
  if (r < 0.79) return 'sparkle';
  if (r < 0.88) return 'sleepy';
  if (r < 0.94) return 'fierce';
  return 'surprised';
}

function GlbPlushieMesh({
  source,
  preset,
  squishUniforms,
  meshScale,
  expressionRigRef,
  onMeshReady,
}: {
  source: GlbModelSource;
  preset: PlushieMaterialPreset;
  squishUniforms: SquishUniforms;
  meshScale: number;
  expressionRigRef: { current: ExpressionRig | null };
  onMeshReady?: () => void;
}) {
  const gltf = useGLTF(source.url);

  const built = useMemo(() => {
    const root = source.nodeName
      ? gltf.scene.getObjectByName(source.nodeName)?.clone(true) ?? gltf.scene.clone(true)
      : gltf.scene.clone(true);

    const bodyMaterial = createToonSquishMaterial(preset, squishUniforms);
    const eyeMaterial = createRigidEyeMaterial(
      preset.eyeColor ?? '#fffef9',
      squishUniforms,
    );
    const rig: ExpressionRig = { blinkIndex: -1, eyeHalfOffset: 0.225 };
    const anchorCenter = new THREE.Vector3(0, 0.05, 0.94);
    let bodyMesh: THREE.Mesh | null = null;
    let refEyeHalfWidth = 0.34;
    let fallbackFrontZ = 0.9;

    root.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      const lowerName = mesh.name.toLowerCase();
      const isEye = lowerName.includes('eyes_');

      // Disable shadow-map casting/receiving on squishy meshes to eliminate black
      // self-shadowing glitches where vertex squish displaces behind un-squished depth
      mesh.castShadow = false;
      mesh.receiveShadow = false;

      if (!isEye && !bodyMesh) {
        bodyMesh = mesh;
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          fallbackFrontZ = mesh.geometry.boundingBox.max.z;
        }
      }

      if (lowerName.includes('eyes_neutral')) {
        rig.neutral = mesh;
        const dict = mesh.morphTargetDictionary;
        if (dict && typeof dict.Blink === 'number') {
          rig.blinkIndex = dict.Blink;
        } else if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) {
          rig.blinkIndex = 0;
        }
        // Compute exact face center anchor in mesh-local space so all eye meshes
        // ride the squishing body rigidly without inflating or distorting like cloth!
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          mesh.geometry.boundingBox.getCenter(anchorCenter);
        }
        mesh.visible = true;
      } else if (lowerName.includes('eyes_squish')) {
        rig.squish = mesh;
        mesh.visible = false;
      } else if (lowerName.includes('eyes_surprised')) {
        rig.surprised = mesh;
        mesh.visible = false;
      } else if (lowerName.includes('eyes_dizzy')) {
        rig.dizzy = mesh;
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          refEyeHalfWidth = Math.max(
            Math.abs(mesh.geometry.boundingBox.min.x),
            Math.abs(mesh.geometry.boundingBox.max.x),
          );
        }
        mesh.visible = false;
      } else if (lowerName.includes('eyes_sleepy')) {
        rig.sleepy = mesh;
        mesh.visible = false;
      }

      mesh.material = isEye ? eyeMaterial : bodyMaterial;
    });

    // Conform all 6 bold procedural 3D expression meshes directly onto this GLB's exact body surface
    const eyeParent = rig.neutral?.parent ?? root;
    const widthScale = THREE.MathUtils.clamp(refEyeHalfWidth / 0.34, 0.85, 1.02);
    rig.eyeHalfOffset = 0.225 * widthScale;
    for (const expr of EXTRA_EXPRESSIONS) {
      const geo = getConformedExpressionGeometry(
        source.url,
        expr,
        bodyMesh,
        anchorCenter.y,
        fallbackFrontZ,
        widthScale,
      );
      const extraMesh = new THREE.Mesh(geo, eyeMaterial);
      extraMesh.name = `Eyes_${expr}`;
      extraMesh.castShadow = false;
      extraMesh.receiveShadow = false;
      extraMesh.visible = false;
      eyeParent.add(extraMesh);
      rig[expr] = extraMesh;
    }

    squishUniforms.uFaceAnchor.value.copy(anchorCenter);

    return { root, bodyMaterial, eyeMaterial, rig };
  }, [gltf.scene, source.nodeName, source.url, preset, squishUniforms]);

  useEffect(() => {
    expressionRigRef.current = built.rig;
    onMeshReady?.();
    return () => {
      expressionRigRef.current = null;
      built.bodyMaterial.dispose();
      built.eyeMaterial.dispose();
    };
  }, [built, expressionRigRef, onMeshReady]);

  return (
    <primitive
      object={built.root}
      scale={meshScale}
      rotation={source.rotationOffset ?? [0, 0, 0]}
    />
  );
}

export const PlushieBody = memo(function PlushieBody({
  instance,
  definition,
  config,
  registerHandle,
  unregisterHandle,
  onVisualReady,
}: PlushieBodyProps) {
  const bodyRef = useRef<RapierRigidBody | null>(null);
  const visualGroupRef = useRef<THREE.Group | null>(null);
  const expressionRigRef = useRef<ExpressionRig | null>(null);
  const handleRef = useRef<PlushieRuntimeHandle | null>(null);

  const visualRadius = definition.baseRadius * instance.scaleJitter;
  const colliderRadius = visualRadius * definition.colliderRatio;

  const meshScale =
    definition.source.type === 'glb'
      ? visualRadius * (definition.source.scale ?? 1)
      : 1.0;

  const geometry = useMemo(() => {
    if (definition.source.type === 'superellipsoid') {
      return getSuperellipsoidGeometry(definition.source, visualRadius);
    }
    return null;
  }, [definition.source, visualRadius]);

  const squishUniforms = useMemo(
    () => createSquishUniforms(definition.material),
    [definition.material],
  );

  const proceduralMaterial = useMemo(() => {
    if (definition.source.type !== 'superellipsoid') return null;
    return createToonSquishMaterial(definition.material, squishUniforms);
  }, [definition.source.type, definition.material, squishUniforms]);

  useEffect(() => {
    if (!proceduralMaterial) return;
    return () => {
      proceduralMaterial.dispose();
    };
  }, [proceduralMaterial]);

  const handleMeshReady = useCallback(() => {
    // Restart elastic pop-in curve from 0.01 the exact frame the GLB resolves from Suspense
    if (handleRef.current) {
      handleRef.current.spawnedAt = performance.now() * 0.001;
    }
    if (visualGroupRef.current) {
      visualGroupRef.current.scale.setScalar(0.01);
    }
    onVisualReady?.();
  }, [onVisualReady]);

  // Register handle with PlushieScene's physics, squish, and reactive expression loop
  useEffect(() => {
    const body = bodyRef.current;
    const visualGroup = visualGroupRef.current;
    if (!body || !visualGroup) return;

    const nowSec = performance.now() * 0.001;
    const initialIdle = pickInitialIdleMood(instance.id);
    const bounceColor = new THREE.Color(
      definition.material.subsurfaceColor || definition.material.color,
    );
    const handle: PlushieRuntimeHandle = {
      id: instance.id,
      body,
      visualGroup,
      squishUniforms,
      bounceColor,
      cachedMass: Math.max(0.15, body.mass()),
      meshScale,
      visualRadius,
      spawnedAt: nowSec,
      expressionRigRef,
      currentExpr: initialIdle,
      idleExpr: initialIdle,
      nextIdleMoodAt: nowSec + 4.5 + ((instance.id * 2.13) % 6.0),
      exprHoldUntil: 0,
      exprPopScale: 1,
      exprPopVel: 0,
      eyeGazeX: 0,
      eyeGazeY: 0,
      nextBlinkAt: nowSec + 1.2 + ((instance.id * 1.37) % 3.8),
      blinkStart: -1,
      worldPos: new THREE.Vector3(...instance.spawnPosition),
      worldQuat: new THREE.Quaternion(),
      invQuat: new THREE.Quaternion(),
      prevVel: new THREE.Vector3(...instance.spawnVelocity),
      squashAmount: 0,
      squashVelocity: 0,
      squashAxis: new THREE.Vector3(0, 1, 0),
    };

    handleRef.current = handle;
    registerHandle(instance.id, handle);
    if (definition.source.type !== 'glb') {
      onVisualReady?.();
    }
    return () => {
      handleRef.current = null;
      unregisterHandle(instance.id);
    };
  }, [
    instance.id,
    instance.spawnPosition,
    instance.spawnVelocity,
    squishUniforms,
    definition.source.type,
    definition.material.subsurfaceColor,
    definition.material.color,
    meshScale,
    visualRadius,
    registerHandle,
    unregisterHandle,
    onVisualReady,
  ]);

  // Keep damping synced dynamically when user adjusts the Physics Tuner
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    body.setLinearDamping(config.linearDamping);
    body.setAngularDamping(config.angularDamping);
  }, [config.linearDamping, config.angularDamping]);

  return (
    <RigidBody
      ref={bodyRef}
      type="dynamic"
      colliders={false}
      position={instance.spawnPosition}
      rotation={instance.spawnRotation}
      linearVelocity={instance.spawnVelocity}
      linearDamping={config.linearDamping}
      angularDamping={config.angularDamping}
      canSleep={false}
      ccd={false}
    >
      <BallCollider
        args={[colliderRadius]}
        restitution={0.44}
        friction={0.06}
        density={1.0}
      />
      <group ref={visualGroupRef} scale={0.01}>
        {definition.source.type === 'superellipsoid' && geometry && proceduralMaterial ? (
          <mesh geometry={geometry} material={proceduralMaterial} />
        ) : definition.source.type === 'glb' ? (
          <GlbErrorBoundary
            fallback={
              <FallbackPlushieMesh
                radius={visualRadius}
                preset={definition.material}
                squishUniforms={squishUniforms}
              />
            }
          >
            <Suspense fallback={null}>
              <GlbPlushieMesh
                source={definition.source}
                preset={definition.material}
                squishUniforms={squishUniforms}
                meshScale={meshScale}
                expressionRigRef={expressionRigRef}
                onMeshReady={handleMeshReady}
              />
            </Suspense>
          </GlbErrorBoundary>
        ) : null}
      </group>
    </RigidBody>
  );
});
