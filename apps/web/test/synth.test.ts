import { describe, expect, it } from 'vitest';
import { noise, tone, type SfxContext } from '../src/audio/synth.js';

function spyCtx() {
  const starts: number[] = [];
  const stops: number[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({
    connect() {}, start(t: number) { starts.push(t); }, stop(t: number) { stops.push(t); },
    gain: param(), frequency: param(), type: '',
  }) as never;
  const ctx: SfxContext = {
    currentTime: 5,
    state: 'running',
    sampleRate: 48000,
    destination: {} as AudioNode,
    resume: async () => {},
    createOscillator: node,
    createGain: node,
    createBufferSource: node,
    createBiquadFilter: node,
    createBuffer: (_c, len) => ({ getChannelData: () => new Float32Array(len) }) as never,
  };
  return { ctx, starts, stops };
}

describe('synth', () => {
  it('schedules a tone on the audio clock, offset by `when`', () => {
    const { ctx, starts, stops } = spyCtx();
    tone(ctx, ctx.destination, 'square', 440, 220, 0.1, 0.2, 0.11);
    expect(starts).toEqual([5.11]);
    expect(stops[0]).toBeCloseTo(5.21, 6);
  });

  it('sizes the noise buffer from the context sample rate and never emits an empty buffer', () => {
    const { ctx } = spyCtx();
    let len = -1;
    const c = { ...ctx, createBuffer: (_c: number, l: number) => { len = l; return { getChannelData: () => new Float32Array(l) } as never; } };
    noise(c, ctx.destination, 0.05, 0.5, 2000);
    expect(len).toBe(2400);
    noise(c, ctx.destination, 0, 0.5, 2000);
    expect(len).toBe(1);
  });
});
