import { ACTIONS, type Action } from '../input/bindings.js';

/**
 * Cursor model for the Settings screen.
 *
 * Every other screen is keyboard- and gamepad-first (see useMenu), but Settings was mouse-only:
 * rebinding needed a click on the key cell and the volume/delay/scale rows only had +/- buttons.
 * This module is the pure part of the fix - the row list, the cursor arithmetic and the mapping
 * from a navigation press to the edit it performs - so the React screen stays a thin renderer.
 */

/** The non-binding option rows, in screen order below the two controls columns. */
export type OptionId = 'delay' | 'sfx' | 'music' | 'hitboxes' | 'scale' | 'motion' | 'fullscreen';
export const OPTION_IDS: OptionId[] = ['delay', 'sfx', 'music', 'hitboxes', 'scale', 'motion', 'fullscreen'];

export type SettingsRow = { kind: 'bind'; action: Action } | { kind: 'option'; id: OptionId };

/** One flat vertical list: the eight rebindable actions, then the option rows. */
export const SETTINGS_ROWS: SettingsRow[] = [
  ...ACTIONS.map((action): SettingsRow => ({ kind: 'bind', action })),
  ...OPTION_IDS.map((id): SettingsRow => ({ kind: 'option', id })),
];

/** Vertical move, wrapping like the main menus. */
export function moveRow(i: number, dir: -1 | 1, len: number = SETTINGS_ROWS.length): number {
  return (i + len + dir) % len;
}

/**
 * Horizontal move inside the controls table: left/right switches the player column.
 * Clamped rather than wrapped, so holding left on P1 cannot jump to P2's binding by accident.
 */
export function moveColumn(col: 0 | 1, dir: -1 | 1): 0 | 1 {
  return dir < 0 ? 0 : 1;
}

export type NavKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

/** KeyboardEvent.code -> navigation intent; null for keys Settings should ignore. */
export function navForKey(code: string): NavKey | null {
  if (code === 'KeyW' || code === 'ArrowUp') return 'up';
  if (code === 'KeyS' || code === 'ArrowDown') return 'down';
  if (code === 'KeyA' || code === 'ArrowLeft') return 'left';
  if (code === 'KeyD' || code === 'ArrowRight') return 'right';
  if (code === 'Enter' || code === 'Space') return 'ok';
  if (code === 'Escape') return 'back';
  return null;
}

/** What a navigation press does on the focused row. `move`/`column` are cursor-only. */
export type SettingsEdit =
  | { kind: 'move'; dir: -1 | 1 }
  | { kind: 'column'; dir: -1 | 1 }
  | { kind: 'rebind'; action: Action }
  | { kind: 'bump'; id: OptionId; delta: -1 | 1 }
  | { kind: 'toggle'; id: OptionId }
  | { kind: 'back' };

/**
 * Resolve a navigation press on a row. Left/right adjusts an option row but moves between the
 * player columns on a binding row; ok starts a rebind, toggles a switch, or bumps a value up.
 */
export function settingsEdit(row: SettingsRow, nav: NavKey): SettingsEdit {
  if (nav === 'up') return { kind: 'move', dir: -1 };
  if (nav === 'down') return { kind: 'move', dir: 1 };
  if (nav === 'back') return { kind: 'back' };
  if (row.kind === 'bind') {
    if (nav === 'ok') return { kind: 'rebind', action: row.action };
    return { kind: 'column', dir: nav === 'left' ? -1 : 1 };
  }
  // The two switches have no direction to move in, so any edit press flips them.
  if (row.id === 'hitboxes' || row.id === 'fullscreen') return { kind: 'toggle', id: row.id };
  if (nav === 'ok') return { kind: 'bump', id: row.id, delta: 1 };
  return { kind: 'bump', id: row.id, delta: nav === 'left' ? -1 : 1 };
}
