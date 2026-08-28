/**
 * Facing turn.
 *
 * The sim flips a fighter's facing on a single frame - the moment the two cross over, or the frame
 * a round resets - and the renderer used to write that straight onto the figure's horizontal scale.
 * A whole articulated body mirroring between two display frames reads as a pop, and it is the one
 * remaining place where something visible still moved at sim rate after the position, the pose and
 * the camera were all interpolated.
 *
 * The scale is instead walked from -1 to +1 over `TURN_MS`, which draws as the figure spinning on
 * the spot: the silhouette narrows, passes through its own edge and opens out facing the other way.
 * The travel is measured in wall-clock milliseconds, so a 144 Hz monitor turns for exactly as long
 * as a 60 Hz one.
 *
 * Cosmetic and pure - facing itself still comes from the snapshot, so hitboxes, the sim and replay
 * determinism are untouched. Only the drawn mirror lags, by at most half of `TURN_MS`.
 */

/** Time (ms) a full -1 -> +1 turn takes. About five sim frames: readable, but never sluggish. */
export const TURN_MS = 90;

/**
 * Smallest drawn |scale|. Passing exactly through 0 collapses every stroke in the figure to nothing
 * for one frame, which reads as a flicker rather than as an edge-on body.
 */
export const MIN_TURN_SCALE = 0.08;

/** Longest step honoured (ms). A backgrounded tab or a GC pause resolves the turn, not smears it. */
const MAX_STEP_MS = 200;

/**
 * Advance the drawn scale towards `facing` by `deltaMs` of turn. Returns `facing` outright once it
 * arrives, so a settled fighter stops writing a new scale into the transform every frame.
 */
export function turnStep(cur: number, facing: number, deltaMs: number): number {
  const to = facing >= 0 ? 1 : -1;
  if (!Number.isFinite(cur)) return to;
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return cur;
  const step = (Math.min(deltaMs, MAX_STEP_MS) / TURN_MS) * 2;
  const d = to - cur;
  return Math.abs(d) <= step ? to : cur + Math.sign(d) * step;
}

/** The value actually written to `scale.x`: never so close to zero that the figure disappears. */
export function drawnTurn(cur: number, facing: number): number {
  if (Math.abs(cur) >= MIN_TURN_SCALE) return cur;
  return (cur === 0 ? (facing >= 0 ? 1 : -1) : Math.sign(cur)) * MIN_TURN_SCALE;
}
