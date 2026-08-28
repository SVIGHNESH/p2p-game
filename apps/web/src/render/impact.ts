/**
 * Impact push-in.
 *
 * A landed hit freezes the sim for a few frames (hitstop) and the camera answers it with a small
 * extra zoom. That zoom used to be a binary step written on the sim frame - `1.004` while hitstop
 * was non-zero and `1` otherwise - so the whole view snapped in on one display frame and snapped
 * back out on another, several frames later. It was the last cosmetic left moving at sim rate after
 * position, pose, facing, the camera and the afterimages had all been moved onto the render clock,
 * and being a step rather than a curve it read as a jolt rather than as weight.
 *
 * The push-in is modelled here as an energy in [0,1]: it charges fast while hitstop holds and
 * releases slowly once the fighters start moving again, both measured in wall-clock milliseconds so
 * a 144 Hz monitor and a 60 Hz one see the same hit. The release outlasting hitstop is deliberate -
 * the view is still easing back out as the combo continues, which is what carries the impact past
 * the frozen frames.
 *
 * Pure and cosmetic: the sim never sees the zoom, so rollback and replay determinism are untouched.
 */

/** Extra zoom at full energy, as a fraction. Deliberately tiny - this is weight, not a cut. */
export const IMPACT_ZOOM = 0.018;

/** Time (ms) to charge from rest to full push-in while hitstop holds. */
export const IMPACT_IN_MS = 45;

/** Time (ms) to release all the way back out once hitstop ends. */
export const IMPACT_OUT_MS = 260;

/**
 * Advance the push-in energy. `active` is whether the sim is in hitstop this frame; the charge and
 * release rates differ, so a two-frame hit still reaches most of the way in and then eases out over
 * a much longer, more readable window.
 */
export function impactStep(energy: number, active: boolean, deltaMs: number): number {
  const cur = Number.isFinite(energy) ? Math.min(1, Math.max(0, energy)) : 0;
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return cur;
  // The envelope is linear and clamped at both ends, so an enormous delta (a backgrounded tab, a
  // GC pause) simply resolves it to full or to rest - there is nothing to overshoot into.
  if (active) return Math.min(1, cur + deltaMs / IMPACT_IN_MS);
  return Math.max(0, cur - deltaMs / IMPACT_OUT_MS);
}

/**
 * The multiplier written into the camera zoom. Reduced motion removes it outright, like the screen
 * shake: the hit still lands in hitstop, sparks and sound, but the viewport does not move for it.
 */
export function impactZoom(energy: number, reduced: boolean): number {
  if (reduced) return 1;
  const e = Number.isFinite(energy) ? Math.min(1, Math.max(0, energy)) : 0;
  return 1 + e * IMPACT_ZOOM;
}
