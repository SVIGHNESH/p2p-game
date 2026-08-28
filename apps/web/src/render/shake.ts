/**
 * Screen shake as a damped, directional oscillation.
 *
 * The first version re-rolled `Math.random()` into the camera offset on every display frame, which
 * made the shake (a) pure white noise - the view jittered rather than kicked - and (b) dependent on
 * the refresh rate, since a 144 Hz monitor drew 2.4x as many independent jumps over the same
 * decay window as a 60 Hz one. This models the same energy as a decaying sine wave advanced in
 * milliseconds instead, so the impact reads as a directed punch along the blow and looks identical
 * at any refresh rate.
 *
 * Purely cosmetic and driven only by render-side events; the sim never sees it.
 */

/** Magnitude bleed-off, in px of amplitude per millisecond (mag 26 ~= 360 ms, as before). */
export const SHAKE_DECAY = 1.2 / (1000 / 60);

/** Oscillation rate along the impact axis, in Hz. */
export const SHAKE_HZ = 26;

/** The perpendicular axis wobbles at a slower, non-harmonic rate so the motion is not a straight line. */
export const SHAKE_HZ_CROSS = 17;

/**
 * Largest amplitude any effect asks for (the KO kick). The stage is drawn with at least this much
 * bleed outside the view so a shake can never slide the backdrop off and expose the clear colour.
 */
export const SHAKE_MAX = 26;

/** Cross-axis amplitude as a fraction of the impact axis. */
export const SHAKE_CROSS = 0.45;

export interface ShakeState {
  /** Remaining amplitude in logical px. */
  mag: number;
  /** Milliseconds since the current impulse started; drives the oscillation phase. */
  t: number;
  /** Unit direction of the impact (the blow's push), x dominant. */
  dx: number;
  dy: number;
}

export function shakeInit(): ShakeState {
  return { mag: 0, t: 0, dx: 1, dy: 0 };
}

/**
 * Add an impulse. A stronger hit takes over the direction and phase; a weaker one landing during a
 * bigger shake is ignored, so a jab during a KO cannot flatten the KO's kick.
 */
export function shakeAdd(s: ShakeState, mag: number, dx: number, dy: number): void {
  if (mag <= s.mag) return;
  s.mag = mag;
  s.t = 0;
  const len = Math.hypot(dx, dy);
  s.dx = len > 0 ? dx / len : 1;
  s.dy = len > 0 ? dy / len : 0;
}

/** Advance by `dtMs` and return the camera offset for this display frame. */
export function shakeStep(s: ShakeState, dtMs: number): { x: number; y: number } {
  if (s.mag <= 0) return { x: 0, y: 0 };
  s.t += dtMs;
  s.mag = Math.max(0, s.mag - SHAKE_DECAY * dtMs);
  if (s.mag <= 0) {
    s.mag = 0;
    return { x: 0, y: 0 };
  }
  const sec = s.t / 1000;
  const along = Math.sin(sec * SHAKE_HZ * Math.PI * 2) * s.mag;
  const cross = Math.sin(sec * SHAKE_HZ_CROSS * Math.PI * 2) * s.mag * SHAKE_CROSS;
  // Rotate (along, cross) onto the impact axis and its perpendicular.
  return { x: along * s.dx - cross * s.dy, y: along * s.dy + cross * s.dx };
}
