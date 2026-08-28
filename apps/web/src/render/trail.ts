/**
 * Motion afterimages ("trails").
 *
 * Everything the fighter does is already drawn at display rate (position, pose, facing), but a
 * fast move - a dash, a launcher, a super travelling half the stage - still reads as a figure
 * that was here and is now there, because a single silhouette carries no history. Fighting games
 * solve this with afterimages: a short-lived ghost of the recent poses, fading behind the body.
 * It is the cheapest way to make speed legible without motion blur.
 *
 * Trails are emitted from sim frames (so the samples sit on real simulated positions) and aged in
 * wall-clock milliseconds on the render ticker, so the fade lasts the same time at any refresh
 * rate. Purely cosmetic: nothing here is read by the sim, so rollback and replay stay
 * deterministic.
 */

import type { Pose } from './pose.js';

/** Speed (logical px per sim frame) a fighter must exceed before it leaves afterimages. */
export const TRAIL_SPEED = 9;
/** How long one afterimage lives, in milliseconds. */
export const TRAIL_MS = 150;
/** Minimum gap between emitted samples (ms of sim time), so a long dash does not queue dozens. */
export const TRAIL_GAP_MS = 28;
/** Hard cap on live samples per fighter; bounds the per-frame draw cost. */
export const TRAIL_MAX = 5;
/** Alpha of the freshest afterimage. */
export const TRAIL_ALPHA = 0.32;

export interface TrailSample {
  x: number;
  y: number;
  /** Drawn horizontal scale at emit time (see turn.ts), so a ghost mirrors the way the body did. */
  scaleX: number;
  pose: Pose;
  /**
   * Fill colour at emit time. The body's colour changes on hit (white flash), and a ghost is a
   * record of a past frame - re-reading the live colour would repaint the whole trail white the
   * instant a dash is counter-hit.
   */
  color: number;
  /** Remaining life in ms; starts at TRAIL_MS and counts down. */
  life: number;
}

/**
 * Whether a step of `dx`/`dy` logical px between two sim frames is fast enough to leave a ghost.
 * A teleport (round reset, throw warp) is not motion and must not smear a trail across the stage,
 * so anything absurdly large is rejected too.
 */
export function trailWorthy(dx: number, dy: number, snapDist: number): boolean {
  const d2 = dx * dx + dy * dy;
  return d2 > TRAIL_SPEED * TRAIL_SPEED && d2 <= snapDist * snapDist;
}

/** Age every sample by `dtMs` and drop the expired ones. Returns a new array. */
export function trailStep(samples: readonly TrailSample[], dtMs: number): TrailSample[] {
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const out: TrailSample[] = [];
  for (const s of samples) {
    const life = s.life - dt;
    if (life > 0) out.push({ ...s, life });
  }
  return out;
}

/**
 * Append a sample, honouring the emit gap and the cap. The gap is measured against the freshest
 * live sample's age, so a fighter held at speed emits at a steady cadence instead of once per
 * sim frame.
 */
export function trailPush(samples: readonly TrailSample[], sample: Omit<TrailSample, 'life'>): TrailSample[] {
  const newest = samples[samples.length - 1];
  if (newest && TRAIL_MS - newest.life < TRAIL_GAP_MS) return samples as TrailSample[];
  const next = [...samples, { ...sample, life: TRAIL_MS }];
  return next.length > TRAIL_MAX ? next.slice(next.length - TRAIL_MAX) : next;
}

/** Draw alpha for a sample: linear fade from TRAIL_ALPHA at birth to 0 at expiry. */
export function trailAlpha(life: number): number {
  const t = life / TRAIL_MS;
  return (t < 0 ? 0 : t > 1 ? 1 : t) * TRAIL_ALPHA;
}
