/**
 * Analog stick thresholds, shared by the fight input poller and the menu navigator so a stick feels
 * the same in both.
 */

/** Deflection needed to turn a direction on. */
export const AXIS_ON = 0.5;
/**
 * Deflection a direction must fall back below to turn off again.
 *
 * A single threshold makes a stick resting near it chatter: worn or noisy hardware wobbles either
 * side of 0.5 and the direction bit flips on and off every sample, so a walk stutters, a held crouch
 * drops out mid-move, and a menu cursor jumps on the spurious rising edges. Requiring the stick to
 * travel back to AXIS_OFF before the bit clears (a Schmitt trigger) turns that band into a dead zone
 * the noise cannot cross.
 */
export const AXIS_OFF = 0.3;

/**
 * True while axis value `v` is deflected far enough in direction `sign` (+1 = right/down).
 * `held` says whether this direction was on last sample and selects the looser release threshold.
 */
export function axisHeld(v: number, sign: 1 | -1, held: boolean): boolean {
  return sign * v > (held ? AXIS_OFF : AXIS_ON);
}
