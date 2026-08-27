import { describe, expect, it } from 'vitest';
import { UI_CUES, UI_THROTTLE_MS, UiSfx } from '../src/audio/ui.js';
import type { SfxContext } from '../src/audio/synth.js';

/** Fake AudioContext that records node creation but plays nothing. */
function fakeCtx(): SfxContext & { nodes: number; resumed: number } {
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = (extra: object = {}) => {
    c.nodes++;
    return { connect() {}, start() {}, stop() {}, gain: param(), frequency: param(), type: '', ...extra } as never;
  };
  const c = {
    nodes: 0,
    resumed: 0,
    currentTime: 0,
    state: 'running',
    sampleRate: 48000,
    destination: {} as AudioNode,
    resume: async () => { c.resumed++; },
    createOscillator: () => node(),
    createGain: () => node(),
    createBufferSource: () => node(),
    createBiquadFilter: () => node(),
    createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }) as never,
  };
  return c;
}

describe('UiSfx', () => {
  it('synthesises every cue', () => {
    const ctx = fakeCtx();
    const ui = new UiSfx(1, ctx);
    UI_CUES.forEach((cue, i) => expect(ui.play(cue, i * UI_THROTTLE_MS * 2)).toBe(true));
    expect(ui.played).toBe(UI_CUES.length);
    expect(ctx.nodes).toBeGreaterThan(UI_CUES.length);
  });

  it('skips synthesis entirely when muted, and resumes when unmuted', () => {
    const ctx = fakeCtx();
    const ui = new UiSfx(0, ctx);
    const before = ctx.nodes;
    expect(ui.play('confirm', 0)).toBe(false);
    expect(ctx.nodes).toBe(before);
    ui.setVolume(0.5);
    expect(ui.play('confirm', 1000)).toBe(true);
  });

  it('throttles cues fired closer together than UI_THROTTLE_MS, so a held key does not machine-gun', () => {
    const ui = new UiSfx(1, fakeCtx());
    expect(ui.play('move', 0)).toBe(true);
    expect(ui.play('move', UI_THROTTLE_MS - 1)).toBe(false);
    expect(ui.play('move', UI_THROTTLE_MS)).toBe(true);
    expect(ui.played).toBe(2);
  });

  it('resumes a suspended context on the first cue (autoplay unlock)', () => {
    const ctx = fakeCtx();
    ctx.state = 'suspended';
    const ui = new UiSfx(1, ctx);
    ui.play('lock', 0);
    expect(ctx.resumed).toBe(1);
  });
});
