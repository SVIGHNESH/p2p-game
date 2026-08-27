import { describe, expect, it } from 'vitest';
import { OPTION_IDS, SETTINGS_ROWS, moveColumn, moveRow, navForKey, settingsEdit } from '../src/ui/settingsNav.js';
import { ACTIONS } from '../src/input/bindings.js';

describe('settings rows', () => {
  it('lists every binding then every option', () => {
    expect(SETTINGS_ROWS).toHaveLength(ACTIONS.length + OPTION_IDS.length);
    expect(SETTINGS_ROWS.slice(0, ACTIONS.length).every((r) => r.kind === 'bind')).toBe(true);
    expect(SETTINGS_ROWS.filter((r) => r.kind === 'option').map((r) => (r as { id: string }).id)).toEqual(OPTION_IDS);
  });
});

describe('cursor', () => {
  it('wraps vertically', () => {
    expect(moveRow(0, -1)).toBe(SETTINGS_ROWS.length - 1);
    expect(moveRow(SETTINGS_ROWS.length - 1, 1)).toBe(0);
    expect(moveRow(3, 1)).toBe(4);
  });
  it('clamps the player column instead of wrapping', () => {
    expect(moveColumn(0, -1)).toBe(0);
    expect(moveColumn(0, 1)).toBe(1);
    expect(moveColumn(1, 1)).toBe(1);
    expect(moveColumn(1, -1)).toBe(0);
  });
});

describe('navForKey', () => {
  it('accepts WASD and arrows', () => {
    expect(navForKey('KeyW')).toBe('up');
    expect(navForKey('ArrowDown')).toBe('down');
    expect(navForKey('KeyA')).toBe('left');
    expect(navForKey('ArrowRight')).toBe('right');
    expect(navForKey('Enter')).toBe('ok');
    expect(navForKey('Escape')).toBe('back');
  });
  it('ignores everything else, so rebindable keys are not swallowed', () => {
    expect(navForKey('KeyU')).toBeNull();
    expect(navForKey('Tab')).toBeNull();
  });
});

describe('settingsEdit', () => {
  const bind = SETTINGS_ROWS[0]!;
  const sfx = SETTINGS_ROWS.find((r) => r.kind === 'option' && r.id === 'sfx')!;
  const boxes = SETTINGS_ROWS.find((r) => r.kind === 'option' && r.id === 'hitboxes')!;

  it('moves vertically from any row', () => {
    expect(settingsEdit(bind, 'up')).toEqual({ kind: 'move', dir: -1 });
    expect(settingsEdit(sfx, 'down')).toEqual({ kind: 'move', dir: 1 });
  });
  it('switches player column on a binding row', () => {
    expect(settingsEdit(bind, 'right')).toEqual({ kind: 'column', dir: 1 });
    expect(settingsEdit(bind, 'ok')).toEqual({ kind: 'rebind', action: ACTIONS[0] });
  });
  it('adjusts a value row with left/right and raises it with ok', () => {
    expect(settingsEdit(sfx, 'left')).toEqual({ kind: 'bump', id: 'sfx', delta: -1 });
    expect(settingsEdit(sfx, 'right')).toEqual({ kind: 'bump', id: 'sfx', delta: 1 });
    expect(settingsEdit(sfx, 'ok')).toEqual({ kind: 'bump', id: 'sfx', delta: 1 });
  });
  it('toggles the switch row on any horizontal or ok press', () => {
    for (const n of ['left', 'right', 'ok'] as const) expect(settingsEdit(boxes, n)).toEqual({ kind: 'toggle', id: 'hitboxes' });
  });
  it('goes back from every row', () => {
    expect(settingsEdit(bind, 'back')).toEqual({ kind: 'back' });
    expect(settingsEdit(boxes, 'back')).toEqual({ kind: 'back' });
  });
});
