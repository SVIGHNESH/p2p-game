import { describe, expect, it } from 'vitest';
import { canPause, escapeAction, shouldAutoPause } from '../src/ui/pause.js';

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
