/**
 * Stage definitions: purely cosmetic, drawn procedurally (no atlases) so they load instantly.
 * Each stage is a set of parallax layers behind the fighters; the sim never reads any of this.
 */
/**
 * Extra stage drawn outside the 1280x720 view, in logical px on every side.
 *
 * The world container is offset by the screen shake (up to `SHAKE_MAX` px) with no compensating
 * zoom, so a stage drawn exactly to the view edges slides off on a heavy hit or a KO and shows a
 * strip of the renderer's clear colour. Everything painted into the sky and the floor is extended
 * by this much so the shake always has stage under it.
 */
export const STAGE_BLEED = 32;

export interface StageLayer {
  /** 0 = pinned to the sky, 1 = moves with the floor. */
  depth: number;
  /** Fill colour for the silhouettes. */
  color: number;
  alpha: number;
  /** Pseudo-random silhouettes seeded by index (deterministic per stage). */
  shapes: 'towers' | 'hills' | 'pillars' | 'stars';
}

export interface StageDef {
  id: string;
  name: string;
  /** Sky gradient top / bottom and the horizon glow colour. */
  skyTop: number;
  skyBottom: number;
  horizon: number;
  floor: number;
  floorLine: number;
  layers: StageLayer[];
}

export const STAGES: readonly StageDef[] = [
  {
    id: 'neon-district', name: 'Neon District',
    skyTop: 0x0b0d12, skyBottom: 0x141826, horizon: 0xf5c542, floor: 0x070910, floorLine: 0xf5c542,
    layers: [
      { depth: 0.05, color: 0xffffff, alpha: 0.5, shapes: 'stars' },
      { depth: 0.2, color: 0x1a2038, alpha: 1, shapes: 'towers' },
      { depth: 0.45, color: 0x10141f, alpha: 1, shapes: 'towers' },
    ],
  },
  {
    id: 'ember-temple', name: 'Ember Temple',
    skyTop: 0x1a0a0a, skyBottom: 0x3a1410, horizon: 0xff6b3b, floor: 0x140806, floorLine: 0xff6b3b,
    layers: [
      { depth: 0.15, color: 0x2a0f0c, alpha: 1, shapes: 'hills' },
      { depth: 0.4, color: 0x1c0a08, alpha: 1, shapes: 'pillars' },
      { depth: 0.7, color: 0x120605, alpha: 1, shapes: 'pillars' },
    ],
  },
  {
    id: 'frost-summit', name: 'Frost Summit',
    skyTop: 0x0a1020, skyBottom: 0x1d3250, horizon: 0x9fd8ff, floor: 0x0d1626, floorLine: 0x9fd8ff,
    layers: [
      { depth: 0.05, color: 0xffffff, alpha: 0.7, shapes: 'stars' },
      { depth: 0.2, color: 0x223b5c, alpha: 1, shapes: 'hills' },
      { depth: 0.5, color: 0x152a44, alpha: 1, shapes: 'hills' },
    ],
  },
] as const;

export const STAGE_COUNT = STAGES.length;

/** Any out-of-range or non-integer index (old replays, hostile peers) falls back to stage 0. */
export function clampStage(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n >= STAGE_COUNT) return 0;
  return n;
}

/** Small deterministic PRNG so silhouettes are identical on every machine and every mount. */
export function stageRng(seed: number): () => number {
  let s = (seed * 2654435761 + 0x9e3779b9) >>> 0;
  return () => {
    s = (s ^ (s << 13)) >>> 0; s = (s ^ (s >>> 17)) >>> 0; s = (s ^ (s << 5)) >>> 0;
    return s / 0x100000000;
  };
}
