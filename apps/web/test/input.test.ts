import { describe, expect, it } from 'vitest';
import { IN_DOWN, IN_LK, IN_LP, IN_RIGHT, IN_UP, createState, MAX_HP } from '@gamep2p/sim';
import { InputPoller, padMask } from '../src/input/poller.js';
import { hudFrom } from '../src/match.js';
import { DEFAULT_P1, DEFAULT_P2, ACTIONS } from '../src/input/bindings.js';

function pad(pressed: number[], axes: number[] = [0, 0]): Gamepad {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 }));
  return { buttons, axes } as unknown as Gamepad;
}

describe('gamepad mapping', () => {
  it('maps dpad, stick and face buttons to the sim bitmask', () => {
    expect(padMask(pad([12, 15, 2, 0]))).toBe(IN_UP | IN_RIGHT | IN_LP | IN_LK);
    expect(padMask(pad([], [0.9, 0.8]))).toBe(IN_RIGHT | IN_DOWN);
    expect(padMask(pad([], [0.3, -0.3]))).toBe(0);
  });
});

describe('default bindings', () => {
  it('do not overlap between players', () => {
    const p1 = new Set(ACTIONS.map((a) => DEFAULT_P1[a]));
    for (const a of ACTIONS) expect(p1.has(DEFAULT_P2[a])).toBe(false);
  });
});

describe('hudFrom', () => {
  it('reads full health and round 1 from a fresh state', () => {
    const h = hudFrom(createState(1));
    expect(h.hp).toEqual([1, 1]);
    expect(h.round).toBe(0);
    expect(h.wins).toEqual([0, 0]);
    expect(h.timer).toBe(99);
    expect(MAX_HP).toBeGreaterThan(0);
  });
});

describe('gamepad menu navigation', () => {
  it('maps the standard layout to nav bits and reports rising edges only', async () => {
    const { NAV, padNavMask, PadEdges } = await import('../src/input/padNav.js');
    expect(padNavMask(null)).toBe(0);
    expect(padNavMask(pad([0, 14]))).toBe(NAV.ok | NAV.left);
    expect(padNavMask(pad([1], [0, 0.9]))).toBe(NAV.back | NAV.down);
    expect(padNavMask(pad([3], [-0.9, -0.9]))).toBe(NAV.back | NAV.up | NAV.left);
    expect(padNavMask(pad([], [0.4, -0.4]))).toBe(0);
    const edges = new PadEdges();
    expect(edges.next([pad([0]), null])).toEqual([NAV.ok, 0]);
    expect(edges.next([pad([0]), pad([15])])).toEqual([0, NAV.right]);
    expect(edges.next([pad([]), pad([15, 0])])).toEqual([0, NAV.ok]);
    expect(edges.next([pad([0]), null])).toEqual([NAV.ok, 0]);
  });
});

describe('poller edge flush', () => {
  /** Minimal Window stand-in: enough of addEventListener/removeEventListener to drive attach(). */
  function fakeWindow() {
    const ls: Record<string, Array<(e: never) => void>> = {};
    return {
      target: {
        addEventListener: (t: string, f: (e: never) => void) => { (ls[t] ??= []).push(f); },
        removeEventListener: (t: string, f: (e: never) => void) => { ls[t] = (ls[t] ?? []).filter((g) => g !== f); },
      } as unknown as Window,
      fire: (t: string, e: unknown) => (ls[t] ?? []).forEach((f) => f(e as never)),
      count: (t: string) => (ls[t] ?? []).length,
    };
  }

  it('calls back on a press and on the matching release, with the new mask already visible', () => {
    const poller = new InputPoller([DEFAULT_P1, DEFAULT_P2]);
    const w = fakeWindow();
    const seen: number[] = [];
    const detach = poller.attach(w.target, () => { seen.push(poller.sample()[0]); });

    w.fire('keydown', { code: DEFAULT_P1.LP, repeat: false, preventDefault: () => {} });
    expect(seen).toEqual([IN_LP]);
    w.fire('keyup', { code: DEFAULT_P1.LP });
    expect(seen).toEqual([IN_LP, 0]);

    detach();
    expect(w.count('keydown')).toBe(0);
  });

  it('ignores auto-repeat and releases of keys that were never held', () => {
    const poller = new InputPoller([DEFAULT_P1, DEFAULT_P2]);
    const w = fakeWindow();
    let edges = 0;
    poller.attach(w.target, () => { edges++; });

    w.fire('keydown', { code: DEFAULT_P1.LP, repeat: true, preventDefault: () => {} });
    w.fire('keyup', { code: DEFAULT_P1.RK });
    expect(edges).toBe(0);
  });

  it('works without a callback', () => {
    const poller = new InputPoller([DEFAULT_P1, DEFAULT_P2]);
    const w = fakeWindow();
    poller.attach(w.target);
    expect(() => w.fire('keydown', { code: DEFAULT_P1.LP, repeat: false, preventDefault: () => {} })).not.toThrow();
    expect(poller.sample()[0]).toBe(IN_LP);
  });
});
