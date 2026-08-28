import { ALPHA_SLACK, SIM_MS } from './interp.js';

/**
 * Frame pacing for render interpolation.
 *
 * `interp.ts` walks an accumulator across one sim frame between snapshots. Resetting that
 * accumulator to 0 on every arriving `frame` message throws the Worker's jitter straight onto the
 * screen: messages do not land on exact 16.67 ms boundaries, so a snapshot that arrives late leaves
 * the drawn motion frozen at the newest position until it does, and a snapshot that arrives early
 * skips the drawn position forward to it. Either way the fighters advance by an uneven amount of
 * distance per display frame even though the sim is perfectly regular.
 *
 * Carrying the *signed* error into the next interval instead keeps one continuous clock: a late
 * snapshot starts the next interval already part-way in, an early one starts it slightly before the
 * beginning (still finishing the previous segment, back-extrapolated along the new one). Drawn
 * distance per unit of wall-clock time is then constant through the jitter.
 *
 * Pure and cosmetic - the sim state is never touched, so rollback and replay stay deterministic.
 */

/**
 * Largest error (ms) worth carrying, matching the extrapolation slack the interpolator will
 * actually honour. Beyond this the renderer was not merely jittered but stalled (a tab resume, a
 * rollback catch-up burst, a long GC pause), and the clock restarts rather than smear a backlog.
 */
export const MAX_CARRY_MS = SIM_MS * ALPHA_SLACK;

/**
 * Accumulator value to start the next interpolation interval with, given the time elapsed within
 * the previous one when the new snapshot arrived. Zero means "start exactly at the older snapshot".
 */
export function carryOver(elapsedMs: number, spanMs: number = SIM_MS): number {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(spanMs) || spanMs <= 0) return 0;
  const err = elapsedMs - spanMs;
  return err > MAX_CARRY_MS || err < -MAX_CARRY_MS ? 0 : err;
}
