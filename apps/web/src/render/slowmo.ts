import { SIM_MS } from './interp.js';

/**
 * KO slow-motion, seen from the renderer.
 *
 * The sim halves its own speed for the first `KO_SLOWMO_FRAMES` of a KO round end by simply not
 * stepping on alternate frames (see sim.ts). It still *posts* those frames, so the renderer
 * receives the same snapshot twice and, taking each message as a new interpolation segment, draws
 * the fall as move-hold-move-hold: a 30 Hz staircase during the one moment of the match everyone
 * is looking at.
 *
 * The fix is entirely on the render clock: a held frame is ignored for interpolation, and the
 * segment between two *stepped* snapshots is stretched to the two sim frames of wall-clock time it
 * actually occupies. The drawn motion is then continuous half speed at any refresh rate.
 *
 * Pure and cosmetic - nothing here touches sim state, so rollback and replay stay deterministic.
 */

/** Sim phase value for RoundEnd (layout.ts `Phase.RoundEnd`; a const enum cannot be read at runtime). */
export const PHASE_ROUND_END = 2;

/** Is this snapshot inside the KO slow-motion window? */
export function slowmoActive(phase: number, koSlowmo: number, phaseT: number, slowmoFrames: number): boolean {
  return phase === PHASE_ROUND_END && koSlowmo === 1 && phaseT <= slowmoFrames;
}

/**
 * Is this snapshot a frame the sim skipped, i.e. a duplicate of the previous one? The sim holds on
 * odd `S_PHASE_T` values inside the window.
 */
export function slowmoHeld(phase: number, koSlowmo: number, phaseT: number, slowmoFrames: number): boolean {
  return slowmoActive(phase, koSlowmo, phaseT, slowmoFrames) && (phaseT & 1) === 1;
}

/** Wall-clock length of the interpolation segment that starts at this snapshot. */
export function spanMs(active: boolean): number {
  return active ? SIM_MS * 2 : SIM_MS;
}
