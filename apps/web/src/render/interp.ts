/**
 * Render interpolation between two sim snapshots.
 *
 * The sim runs at a fixed 60 Hz in a Worker, but the display ticks at whatever the monitor does
 * (often 120/144 Hz) and Worker `frame` messages arrive with a millisecond or two of jitter.
 * Drawing positions straight from the newest snapshot therefore stutters. Instead the arena keeps
 * the previous and current snapshot positions and the ticker draws somewhere between them.
 *
 * Everything here is pure and cosmetic: the sim state is never touched, so rollback and replay
 * determinism are unaffected.
 */

/** One sim frame at 60 Hz, in milliseconds. */
export const SIM_MS = 1000 / 60;

/**
 * Distance (logical px) beyond which two consecutive snapshots are treated as a teleport
 * (round reset, throw warp) and snapped instead of smeared across a frame.
 */
export const SNAP_DIST = 90;

/** Fraction of the way from the previous snapshot to the current one, clamped to [0, 1]. */
export function alphaFor(elapsedMs: number): number {
  if (!(elapsedMs > 0)) return 0;
  return elapsedMs < SIM_MS ? elapsedMs / SIM_MS : 1;
}

/**
 * Interpolated coordinate. Returns `cur` unchanged when the two snapshots are far enough apart to
 * be a teleport rather than motion.
 */
export function lerpPos(prevX: number, prevY: number, curX: number, curY: number, a: number): { x: number; y: number } {
  const dx = curX - prevX;
  const dy = curY - prevY;
  if (dx * dx + dy * dy > SNAP_DIST * SNAP_DIST) return { x: curX, y: curY };
  return { x: prevX + dx * a, y: prevY + dy * a };
}
