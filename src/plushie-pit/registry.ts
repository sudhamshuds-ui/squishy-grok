import { useGLTF } from '@react-three/drei';
import type { PlushieDefinition } from './types';

/**
 * Default Grok Bot catalog: 6 ultra-smooth Blender core silhouettes paired with
 * 9 deeply saturated, distinct Universe-inspired gradients (sunset orange, electric
 * emerald, hyper cobalt, cyber violet, hot magenta, cosmic indigo, cyan-cobalt,
 * royal orchid, coral-berry). Crisp white reactive eyes on all bots.
 */
export const DEFAULT_PLUSHIE_REGISTRY: PlushieDefinition[] = [
  {
    id: 'grok-orb-indigo',
    label: 'Cosmic Indigo Orb',
    weight: 1.2,
    baseRadius: 0.52,
    colliderRatio: 0.78,
    source: {
      type: 'glb',
      url: '/models/grok_orb.glb',
      scale: 1.0,
    },
    material: {
      color: '#1e1252',
      subsurfaceColor: '#754dff',
      fresnelStrength: 0.36,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#5234c4',
        mid: '#1f1252',
        bottom: '#69185c',
        shadow: '#110830',
        rim: '#a280ff',
      },
    },
  },
  {
    id: 'grok-orb-violet',
    label: 'Cyber Violet Orb',
    weight: 1.2,
    baseRadius: 0.52,
    colliderRatio: 0.78,
    source: {
      type: 'glb',
      url: '/models/grok_orb.glb',
      scale: 1.0,
    },
    material: {
      color: '#572ee6',
      subsurfaceColor: '#996bff',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#9570ff',
        mid: '#572ee6',
        bottom: '#250ea6',
        shadow: '#170773',
        rim: '#bfa3ff',
      },
    },
  },
  {
    id: 'grok-squircle-emerald',
    label: 'Electric Emerald Squircle',
    weight: 1.3,
    baseRadius: 0.54,
    colliderRatio: 0.74,
    source: {
      type: 'glb',
      url: '/models/grok_squircle.glb',
      scale: 1.0,
    },
    material: {
      color: '#15c46e',
      subsurfaceColor: '#42ff9e',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#52f59d',
        mid: '#14c26c',
        bottom: '#067d57',
        shadow: '#035742',
        rim: '#7dffc0',
      },
    },
  },
  {
    id: 'grok-squircle-cobalt',
    label: 'Hyper Cobalt Squircle',
    weight: 1.25,
    baseRadius: 0.53,
    colliderRatio: 0.74,
    source: {
      type: 'glb',
      url: '/models/grok_squircle.glb',
      scale: 1.0,
    },
    material: {
      color: '#244ee8',
      subsurfaceColor: '#5493ff',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#5e99ff',
        mid: '#234de8',
        bottom: '#0c1c9e',
        shadow: '#07106e',
        rim: '#8cb8ff',
      },
    },
  },
  {
    id: 'grok-squircle-seafoam',
    label: 'Cyan Cobalt Squircle',
    weight: 1.15,
    baseRadius: 0.53,
    colliderRatio: 0.74,
    source: {
      type: 'glb',
      url: '/models/grok_squircle.glb',
      scale: 1.0,
    },
    material: {
      color: '#0ea3db',
      subsurfaceColor: '#42f0ff',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#47edd8',
        mid: '#0fa2db',
        bottom: '#1636c4',
        shadow: '#0c1f8a',
        rim: '#7ef7ff',
      },
    },
  },
  {
    id: 'grok-triangle-sakura',
    label: 'Hot Magenta Triangle',
    weight: 1.25,
    baseRadius: 0.54,
    colliderRatio: 0.72,
    source: {
      type: 'glb',
      url: '/models/grok_triangle.glb',
      scale: 1.0,
    },
    material: {
      color: '#e8258f',
      subsurfaceColor: '#ff6bd0',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#ff70cc',
        mid: '#e6248e',
        bottom: '#9c0d62',
        shadow: '#6e0646',
        rim: '#ff9ee0',
      },
    },
  },
  {
    id: 'grok-cloud-sunset',
    label: 'Sunset Flame Cloud',
    weight: 1.35,
    baseRadius: 0.55,
    colliderRatio: 0.74,
    source: {
      type: 'glb',
      url: '/models/grok_cloud.glb',
      scale: 1.0,
    },
    material: {
      color: '#f5541d',
      subsurfaceColor: '#ff9333',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#ffa834',
        mid: '#f5541d',
        bottom: '#b81622',
        shadow: '#820b18',
        rim: '#ffc266',
      },
    },
  },
  {
    id: 'grok-teardrop-orchid',
    label: 'Royal Orchid Teardrop',
    weight: 1.15,
    baseRadius: 0.53,
    colliderRatio: 0.74,
    source: {
      type: 'glb',
      url: '/models/grok_teardrop.glb',
      scale: 1.0,
    },
    material: {
      color: '#862be6',
      subsurfaceColor: '#c775ff',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#bd70ff',
        mid: '#842ae6',
        bottom: '#4a11a6',
        shadow: '#300873',
        rim: '#d99eff',
      },
    },
  },
  {
    id: 'grok-clover-coral',
    label: 'Coral Berry Clover',
    weight: 1.25,
    baseRadius: 0.54,
    colliderRatio: 0.73,
    source: {
      type: 'glb',
      url: '/models/grok_clover.glb',
      scale: 1.0,
    },
    material: {
      color: '#e62942',
      subsurfaceColor: '#ff667d',
      fresnelStrength: 0.34,
      eyeColor: '#fffef9',
      toonGradient: {
        top: '#ff6e6e',
        mid: '#e62942',
        bottom: '#9e0e35',
        shadow: '#6e0624',
        rim: '#ff99a8',
      },
    },
  },
];

// Prioritize hero orb GLB immediately so Frame 1 pops in fast; warm the other 5 GLBs during idle time
const HERO_GLB_URL = '/models/grok_orb.glb';
useGLTF.preload(HERO_GLB_URL);

const secondaryGlbUrls = Array.from(
  new Set(
    DEFAULT_PLUSHIE_REGISTRY.filter(
      (def): def is PlushieDefinition & { source: { type: 'glb'; url: string } } =>
        def.source.type === 'glb' && def.source.url !== HERO_GLB_URL,
    ).map((def) => def.source.url),
  ),
);

if (typeof window !== 'undefined' && secondaryGlbUrls.length > 0) {
  const warmSecondary = () => {
    for (const url of secondaryGlbUrls) {
      useGLTF.preload(url);
    }
  };
  if ('requestIdleCallback' in window) {
    (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback(warmSecondary, { timeout: 600 });
  } else {
    globalThis.setTimeout(warmSecondary, 350);
  }
}

/**
 * Picks a plushie definition from a registry using weighted random selection,
 * optionally avoiding immediate repetition of the last spawned ID.
 */
export function pickWeightedPlushie(
  registry: PlushieDefinition[],
  avoidId?: string,
): PlushieDefinition {
  const safeRegistry = registry.length > 0 ? registry : DEFAULT_PLUSHIE_REGISTRY;
  const candidates =
    safeRegistry.length > 1 && avoidId
      ? safeRegistry.filter((item) => item.id !== avoidId)
      : safeRegistry;

  let totalWeight = 0;
  for (let i = 0; i < candidates.length; i++) {
    totalWeight += Math.max(0.01, candidates[i].weight);
  }

  let r = Math.random() * totalWeight;
  for (let i = 0; i < candidates.length; i++) {
    r -= Math.max(0.01, candidates[i].weight);
    if (r <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

export function getPlushieById(
  registry: PlushieDefinition[],
  id: string,
): PlushieDefinition {
  const safeRegistry = registry.length > 0 ? registry : DEFAULT_PLUSHIE_REGISTRY;
  return safeRegistry.find((item) => item.id === id) ?? safeRegistry[0];
}

/**
 * Helper to extend the default registry with custom procedural or .glb models.
 */
export function extendPlushieRegistry(
  extras: PlushieDefinition[],
  base: PlushieDefinition[] = DEFAULT_PLUSHIE_REGISTRY,
): PlushieDefinition[] {
  const map = new Map<string, PlushieDefinition>();
  for (const item of base) map.set(item.id, item);
  for (const item of extras) map.set(item.id, item);
  return Array.from(map.values());
}
