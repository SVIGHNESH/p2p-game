import type { HudState } from '../match.js';

/**
 * Does anything the HUD actually draws differ between two sim frames?
 *
 * The fight loop hands React a fresh `HudState` object every sim frame, so a naive
 * `setHud` re-renders the whole HUD (health bars, motion timer, combo, pips) 60 times a
 * second while the displayed values are unchanged for seconds at a time. Gating the state
 * update on this predicate keeps the main thread free for Pixi without changing a pixel.
 *
 * Compared: only the fields the HUD renders. `hitstop` and `matchWinner` drive logic that
 * reads the always-current ref, never the rendered state, and `frame` is compared only
 * during replay playback, where the badge doubles as a frame-accurate readout for the
 * single-frame step controls and so cannot be quantised.
 */
export function hudDirty(
  prev: HudState | null,
  next: HudState,
  prevGhost: readonly [number, number],
  nextGhost: readonly [number, number],
  replay: boolean,
): boolean {
  if (prev === null) return true;
  if (replay && next.frame !== prev.frame) return true;
  return (
    next.timer !== prev.timer ||
    next.round !== prev.round ||
    next.phase !== prev.phase ||
    next.hp[0] !== prev.hp[0] ||
    next.hp[1] !== prev.hp[1] ||
    next.wins[0] !== prev.wins[0] ||
    next.wins[1] !== prev.wins[1] ||
    next.combo[0] !== prev.combo[0] ||
    next.combo[1] !== prev.combo[1] ||
    nextGhost[0] !== prevGhost[0] ||
    nextGhost[1] !== prevGhost[1]
  );
}
