import { describe, expect, it } from 'vitest';
import { IN_DOWN, IN_LK, IN_LP, IN_RIGHT } from '@gamep2p/sim';
import { LATCH_MASK, PressLatch } from '../src/input/latch.js';

describe('PressLatch', () => {
  it('remembers an attack press that was released before the next take()', () => {
    const l = new PressLatch();
    l.push(IN_LP);
    l.push(0);
    expect(l.take()).toBe(IN_LP);
  });

  it('drains: a remembered press is handed out exactly once', () => {
    const l = new PressLatch();
    l.push(IN_LP);
    l.push(0);
    expect(l.take()).toBe(IN_LP);
    expect(l.take()).toBe(0);
  });

  it('only latches rising edges, so a held button is not re-fired', () => {
    const l = new PressLatch();
    l.push(IN_LP);
    expect(l.take()).toBe(IN_LP);
    l.push(IN_LP);
    l.push(IN_LP);
    expect(l.take()).toBe(0);
  });

  it('latches a re-press after a release', () => {
    const l = new PressLatch();
    l.push(IN_LP);
    l.take();
    l.push(0);
    l.push(IN_LP);
    expect(l.take()).toBe(IN_LP);
  });

  it('never latches directions', () => {
    const l = new PressLatch();
    l.push(IN_RIGHT | IN_DOWN);
    l.push(0);
    expect(l.take()).toBe(0);
    expect(LATCH_MASK & (IN_RIGHT | IN_DOWN)).toBe(0);
  });

  it('accumulates several buttons tapped inside one frame', () => {
    const l = new PressLatch();
    l.push(IN_LP);
    l.push(0);
    l.push(IN_LK);
    l.push(0);
    expect(l.take()).toBe(IN_LP | IN_LK);
  });

  it('reset forgets pending presses and the edge history', () => {
    const l = new PressLatch();
    l.push(IN_LP);
    l.reset();
    expect(l.take()).toBe(0);
    l.push(IN_LP);
    l.push(0);
    expect(l.take()).toBe(IN_LP);
  });
});

describe('InputPoller tap latching', () => {
  it('reports an attack key pressed and released between samples, but not a direction', async () => {
    const { InputPoller } = await import('../src/input/poller.js');
    const { DEFAULT_P1, DEFAULT_P2 } = await import('../src/input/bindings.js');
    const listeners: Record<string, (e: KeyboardEvent) => void> = {};
    const target = {
      addEventListener: (t: string, f: (e: KeyboardEvent) => void) => { listeners[t] = f; },
      removeEventListener: () => {},
    } as unknown as Window;
    const p = new InputPoller([DEFAULT_P1, DEFAULT_P2]);
    p.attach(target);
    const key = (t: string, code: string) => listeners[t]!({ code, repeat: false, preventDefault: () => {} } as KeyboardEvent);

    key('keydown', DEFAULT_P1.LP);
    key('keyup', DEFAULT_P1.LP);
    key('keydown', DEFAULT_P1.right);
    key('keyup', DEFAULT_P1.right);
    expect(p.sample()[0]).toBe(IN_LP);
    // The tap is consumed by that one sample only.
    expect(p.sample()[0]).toBe(0);
  });

  it('keeps reporting a still-held key across samples', async () => {
    const { InputPoller } = await import('../src/input/poller.js');
    const { DEFAULT_P1, DEFAULT_P2 } = await import('../src/input/bindings.js');
    const listeners: Record<string, (e: KeyboardEvent) => void> = {};
    const target = {
      addEventListener: (t: string, f: (e: KeyboardEvent) => void) => { listeners[t] = f; },
      removeEventListener: () => {},
    } as unknown as Window;
    const p = new InputPoller([DEFAULT_P1, DEFAULT_P2]);
    p.attach(target);
    listeners['keydown']!({ code: DEFAULT_P1.LP, repeat: false, preventDefault: () => {} } as KeyboardEvent);
    expect(p.sample()[0]).toBe(IN_LP);
    expect(p.sample()[0]).toBe(IN_LP);
  });
});
