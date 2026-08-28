import { describe, expect, it } from 'vitest';
import { canPause, escapeAction, movePauseCursor, pauseAction, pauseNavForKey, pauseNavForPad, PAUSE_ITEMS, shouldAutoPause } from '../src/ui/pause.js';
import { NAV } from '../src/input/padNav.js';

const local = { online: false, replay: false, ended: false };

describe('canPause', () => {
  it('allows pausing a local or training match', () => {
    expect(canPause(local)).toBe(true);
  });
  it('refuses online, where the clock is shared with the peer', () => {
    expect(canPause({ ...local, online: true })).toBe(false);
  });
  it('refuses replay playback, which has its own transport', () => {
    expect(canPause({ ...local, replay: true })).toBe(false);
  });
  it('refuses once the match is decided and the results hand-off is pending', () => {
    expect(canPause({ ...local, ended: true })).toBe(false);
  });
});

describe('escapeAction', () => {
  it('closes the move list first, even in a pausable match', () => {
    expect(escapeAction({ ...local, moveList: true, paused: false })).toBe('close-move-list');
  });
  it('toggles pause in a local match', () => {
    expect(escapeAction({ ...local, moveList: false, paused: false })).toBe('toggle-pause');
    expect(escapeAction({ ...local, moveList: false, paused: true })).toBe('toggle-pause');
  });
  it('leaves Escape to the quit/forfeit path online and in replay', () => {
    expect(escapeAction({ ...local, online: true, moveList: false, paused: false })).toBe('other');
    expect(escapeAction({ ...local, replay: true, moveList: false, paused: false })).toBe('other');
  });
});

describe('shouldAutoPause', () => {
  it('pauses a local match when the tab is hidden', () => {
    expect(shouldAutoPause(local, true)).toBe(true);
  });
  it('does nothing while the tab is visible', () => {
    expect(shouldAutoPause(local, false)).toBe(false);
  });
  it('never auto-pauses an online match', () => {
    expect(shouldAutoPause({ ...local, online: true }, true)).toBe(false);
  });
});

describe('pause menu navigation', () => {
  it('wraps the cursor in both directions', () => {
    expect(movePauseCursor(0, -1)).toBe(PAUSE_ITEMS.length - 1);
    expect(movePauseCursor(PAUSE_ITEMS.length - 1, 1)).toBe(0);
    expect(movePauseCursor(0, 1)).toBe(1);
  });
  it('maps both key layouts and ignores everything else', () => {
    expect(pauseNavForKey('KeyW')).toBe('up');
    expect(pauseNavForKey('ArrowDown')).toBe('down');
    expect(pauseNavForKey('Enter')).toBe('ok');
    expect(pauseNavForKey('Space')).toBe('ok');
    expect(pauseNavForKey('Escape')).toBe('back');
    expect(pauseNavForKey('F1')).toBeNull();
    expect(pauseNavForKey('Tab')).toBeNull();
  });
  it('maps a pad mask, preferring directions over buttons', () => {
    expect(pauseNavForPad(NAV.down, NAV)).toBe('down');
    expect(pauseNavForPad(NAV.ok, NAV)).toBe('ok');
    expect(pauseNavForPad(NAV.back, NAV)).toBe('back');
    expect(pauseNavForPad(NAV.left, NAV)).toBeNull();
    expect(pauseNavForPad(NAV.up | NAV.ok, NAV)).toBe('up');
  });
  it('moves on up/down and chooses the row under the cursor on ok', () => {
    expect(pauseAction('down', 0)).toEqual({ kind: 'move', cursor: 1 });
    expect(pauseAction('ok', 1)).toEqual({ kind: 'choose', item: 'restart' });
    expect(pauseAction('ok', 2)).toEqual({ kind: 'choose', item: 'quit' });
  });
  it('treats Escape as resume wherever the cursor is', () => {
    expect(pauseAction('back', 2)).toEqual({ kind: 'choose', item: 'resume' });
  });
  it('lists resume first so a stray Enter cannot quit the match', () => {
    expect(PAUSE_ITEMS[0]).toBe('resume');
    expect(pauseAction('ok', 0)).toEqual({ kind: 'choose', item: 'resume' });
  });
});
