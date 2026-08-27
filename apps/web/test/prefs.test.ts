import { describe, expect, it } from 'vitest';
import { clampInputDelay, loadInputDelay, saveInputDelay } from '../src/prefs.js';

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('input delay prefs', () => {
  it('defaults to 2 and clamps to 0..5', () => {
    expect(loadInputDelay(mem())).toBe(2);
    expect(clampInputDelay('9')).toBe(5);
    expect(clampInputDelay(-3)).toBe(0);
    expect(clampInputDelay('abc')).toBe(2);
    expect(clampInputDelay(3.4)).toBe(3);
  });
  it('round-trips through storage', () => {
    const s = mem();
    expect(saveInputDelay(4, s)).toBe(4);
    expect(loadInputDelay(s)).toBe(4);
    saveInputDelay(11, s);
    expect(loadInputDelay(s)).toBe(5);
  });
});

describe('show hitboxes pref', () => {
  it('defaults off and round-trips', async () => {
    const { loadShowHitboxes, saveShowHitboxes } = await import('../src/prefs.js');
    const s = mem();
    expect(loadShowHitboxes(s)).toBe(false);
    expect(saveShowHitboxes(true, s)).toBe(true);
    expect(loadShowHitboxes(s)).toBe(true);
    saveShowHitboxes(false, s);
    expect(loadShowHitboxes(s)).toBe(false);
  });
});
