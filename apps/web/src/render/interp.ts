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

/**
 * How far past a snapshot (in fractions of a sim frame) the renderer may extrapolate before it
 * gives up and holds. `frame` messages jitter by a millisecond or two either side of the ideal
 * cadence; without a little slack the drawn motion freezes whenever one lands late and jumps
 * whenever one lands early. A quarter frame of slack is ~4 ms and at most ~1 px of overshoot at
 * fighter walk speed, which is far below the stutter it removes.
 */
export const ALPHA_SLACK = 0.25;

/**
 * Fraction of the way from the previous snapshot to the current one, clamped to
 * [-ALPHA_SLACK, 1 + ALPHA_SLACK], where `spanMs` is the wall-clock length of the current
 * segment (two sim frames during KO slow-motion, see slowmo.ts). Values outside [0, 1] extrapolate along the same segment (see
 * pacer.ts): a negative alpha is still finishing the segment before last, an alpha above 1 is
 * running slightly ahead of a snapshot that has not arrived yet.
 */
export function alphaFor(elapsedMs: number, spanMs: number = SIM_MS): number {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(spanMs) || spanMs <= 0) return 0;
  const a = elapsedMs / spanMs;
  if (a < -ALPHA_SLACK) return -ALPHA_SLACK;
  return a > 1 + ALPHA_SLACK ? 1 + ALPHA_SLACK : a;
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

/**
 * Find the previous-frame draw record for a projectile slot.
 *
 * Projectiles live in fixed sim slots but are packed into the draw list only while active, so the
 * list index is not a stable identity: when the older of two live projectiles expires, everything
 * behind it shifts down one index. Pairing the two frames by index would then interpolate the
 * surviving projectile from the dead one's last position, smearing it across the screen for a
 * frame. Pairing by slot keeps each projectile matched to itself, and a projectile that spawned
 * this frame simply has no previous record and is drawn where it is.
 */
export function prevBySlot<T extends { slot: number }>(prev: readonly T[], slot: number): T | undefined {
  for (let i = 0; i < prev.length; i++) if (prev[i]!.slot === slot) return prev[i];
  return undefined;
}
