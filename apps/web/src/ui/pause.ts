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

/** Rows of the pause menu, in display order. */
export const PAUSE_ITEMS = ['resume', 'restart', 'quit'] as const;
export type PauseItem = (typeof PAUSE_ITEMS)[number];

/** Wrapping vertical cursor movement over the pause rows. */
export function movePauseCursor(i: number, dir: -1 | 1): number {
  const n = PAUSE_ITEMS.length;
  return (i + dir + n) % n;
}

export type PauseNav = 'up' | 'down' | 'ok' | 'back';

/**
 * Navigation meaning of a key while the pause menu is open, or null when the key is not a
 * navigation key (F1/F2/F3 and the training Tab keep working with the menu up).
 */
export function pauseNavForKey(code: string): PauseNav | null {
  if (code === 'ArrowUp' || code === 'KeyW') return 'up';
  if (code === 'ArrowDown' || code === 'KeyS') return 'down';
  if (code === 'Enter' || code === 'Space' || code === 'NumpadEnter') return 'ok';
  if (code === 'Escape') return 'back';
  return null;
}

/** Same mapping for a gamepad rising-edge mask (see input/padNav.ts NAV bits). */
export function pauseNavForPad(mask: number, nav: { up: number; down: number; ok: number; back: number }): PauseNav | null {
  if (mask & nav.up) return 'up';
  if (mask & nav.down) return 'down';
  if (mask & nav.ok) return 'ok';
  if (mask & nav.back) return 'back';
  return null;
}

/** Resolve a navigation press into what the pause menu should do. */
export function pauseAction(nav: PauseNav, cursor: number): { kind: 'move'; cursor: number } | { kind: 'choose'; item: PauseItem } {
  if (nav === 'up') return { kind: 'move', cursor: movePauseCursor(cursor, -1) };
  if (nav === 'down') return { kind: 'move', cursor: movePauseCursor(cursor, 1) };
  if (nav === 'back') return { kind: 'choose', item: 'resume' };
  return { kind: 'choose', item: PAUSE_ITEMS[cursor] ?? 'resume' };
}
