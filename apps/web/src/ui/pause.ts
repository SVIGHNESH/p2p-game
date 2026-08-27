/**
 * Pause rules for the fight screen (SPEC 5.2).
 *
 * Only an offline match owns its own clock, so only local and training play can be paused.
 * Online runs a netcode Session whose clock is shared with the peer, and replay playback already
 * has its own Space/step transport, so neither offers the pause menu.
 */
export interface PauseCtx {
  /** True when this is an online (netcode) match. */
  online: boolean;
  /** True when this is replay playback rather than a live match. */
  replay: boolean;
  /** True once the match has been decided and the results hand-off has started. */
  ended: boolean;
}

/** Whether the pause menu may be opened at all in this context. */
export function canPause(c: PauseCtx): boolean {
  return !c.online && !c.replay && !c.ended;
}

/**
 * Next paused value for an Escape press, or null when Escape means something else here.
 * The move list swallows Escape first (it closes itself), matching the F2 overlay's own hint.
 */
export function escapeAction(c: PauseCtx & { moveList: boolean; paused: boolean }): 'close-move-list' | 'toggle-pause' | 'other' {
  if (c.moveList) return 'close-move-list';
  return canPause(c) ? 'toggle-pause' : 'other';
}

/**
 * Whether losing focus should auto-pause. Backgrounding a tab throttles rAF and the worker's
 * timer, so an unattended local match would otherwise keep running the round clock down.
 */
export function shouldAutoPause(c: PauseCtx, hidden: boolean): boolean {
  return hidden && canPause(c);
}
