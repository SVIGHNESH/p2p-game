/**
 * Chip-damage "ghost" health bar state.
 *
 * The gold ghost bar sits behind the coloured fill and lags it: on damage the fill
 * snaps down immediately while the ghost holds the pre-hit value for a beat, then
 * drains to meet it. That hold is what makes a combo readable - you see how much
 * was taken, not just where you ended up.
 */

/** How long the ghost holds the old value before it starts draining (ms). */
export const GHOST_HOLD_MS = 550;

export interface GhostState {
  /** Value the ghost bar is currently drawn at, in [0,1]. */
  value: number;
  /** Timestamp of the most recent drop, or null when the ghost has caught up. */
  since: number | null;
}

export const ghostInit = (value: number): GhostState => ({ value, since: null });

/**
 * Advance the ghost towards `hp`.
 *
 * - Healing (round reset, rematch) snaps the ghost up so the gold never trails a refill.
 * - Damage restarts the hold window; further chip during the hold keeps the original
 *   high-water mark so a whole combo drains as one bar, not a staircase.
 * - Once the hold has elapsed the ghost matches the fill and the CSS transition drains it.
 */
export function ghostStep(prev: GhostState, hp: number, now: number): GhostState {
  if (hp >= prev.value) return { value: hp, since: null };
  if (prev.since === null) return { value: prev.value, since: now };
  if (now - prev.since >= GHOST_HOLD_MS) return { value: hp, since: null };
  return prev;
}
