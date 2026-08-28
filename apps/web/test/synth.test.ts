import { describe, expect, it } from 'vitest';
import { ATTACK_S, envelope, LIMIT_DB, LIMIT_RATIO, limiter, noise, rampGain, tone, VOL_RAMP_S, type SfxContext } from '../src/audio/synth.js';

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

function recorder() {
  const calls: [string, number, number][] = [];
  const param = {
    value: 0,
    setValueAtTime(v: number, t: number) { calls.push(['set', t, v]); },
    exponentialRampToValueAtTime(v: number, t: number) { calls.push(['exp', t, v]); },
  } as unknown as AudioParam;
  return { param, calls };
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

  it('opens every voice with a short exponential rise instead of a click', () => {
    const ramps = recorder();
    envelope(ramps.param, 5, 0.1, 0.4);
    expect(ramps.calls).toEqual([
      ['set', 5, 0.0001],
      ['exp', 5.004, 0.4],
      ['exp', 5.1, 0.001],
    ]);
  });

  it('shortens the attack so it never eats more than a quarter of a very short sound', () => {
    const ramps = recorder();
    envelope(ramps.param, 0, 0.008, 0.2);
    expect(ramps.calls[1]).toEqual(['exp', 0.002, 0.2]);
    expect(ATTACK_S).toBeGreaterThan(0.002);
  });

  it('falls back to instant-on for a non-positive duration', () => {
    const ramps = recorder();
    envelope(ramps.param, 1, 0, 0.5);
    expect(ramps.calls).toEqual([
      ['set', 1, 0.5],
      ['exp', 1, 0.001],
    ]);
  });

  it('never ramps to zero, which an exponential ramp cannot reach', () => {
    const ramps = recorder();
    envelope(ramps.param, 0, 0.1, 0);
    for (const c of ramps.calls) expect(c[2]).toBeGreaterThan(0);
  });
});

describe('limiter', () => {
  const compCtx = () => {
    const made: Record<string, number>[] = [];
    const p = (o: Record<string, number>, k: string) => ({ get value() { return o[k] ?? 0; }, set value(v: number) { o[k] = v; } });
    let connectedTo: unknown = null;
    const ctx = {
      destination: { name: 'dest' } as unknown as AudioNode,
      createDynamicsCompressor: () => {
        const o: Record<string, number> = {};
        made.push(o);
        return {
          threshold: p(o, 'threshold'), knee: p(o, 'knee'), ratio: p(o, 'ratio'),
          attack: p(o, 'attack'), release: p(o, 'release'),
          connect: (d: unknown) => { connectedTo = d; },
        } as unknown as DynamicsCompressorNode;
      },
    } as unknown as SfxContext;
    return { ctx, made, to: () => connectedTo, dest: ctx.destination };
  };

  it('builds a near-brickwall compressor wired to the destination', () => {
    const f = compCtx();
    const node = limiter(f.ctx);
    expect(f.made).toHaveLength(1);
    expect(f.made[0]).toMatchObject({ threshold: LIMIT_DB, knee: 0, ratio: LIMIT_RATIO });
    const c = f.made[0]!;
    expect(c.attack!).toBeGreaterThan(0);
    expect(c.release!).toBeGreaterThan(c.attack!);
    expect(f.to()).toBe(f.dest);
    expect(node).not.toBe(f.dest);
  });

  it('falls back to the destination when the context has no compressor', () => {
    const dest = {} as AudioNode;
    expect(limiter({ destination: dest } as unknown as SfxContext)).toBe(dest);
  });
});

describe('rampGain', () => {
  /** A param that records every scheduling call, with setTargetAtTime available. */
  function smoothParam() {
    const calls: [string, ...number[]][] = [];
    return {
      calls,
      p: {
        value: 0.4,
        cancelScheduledValues(t: number) { calls.push(['cancel', t]); },
        setValueAtTime(v: number, t: number) { calls.push(['set', t, v]); },
        setTargetAtTime(v: number, t: number, tc: number) { calls.push(['target', t, v, tc]); },
      } as unknown as AudioParam,
    };
  }

  it('cancels, anchors at the current value, then approaches the new one', () => {
    const { calls, p } = smoothParam();
    rampGain({ gain: p } as GainNode, 0.9, 2);
    expect(calls).toEqual([['cancel', 2], ['set', 2, 0.4], ['target', 2, 0.9, VOL_RAMP_S / 3]]);
  });

  it('can smooth all the way to silence', () => {
    const { calls, p } = smoothParam();
    rampGain({ gain: p } as GainNode, 0, 0);
    expect(calls[calls.length - 1]).toEqual(['target', 0, 0, VOL_RAMP_S / 3]);
  });

  it('falls back to an instant assignment when the context has no setTargetAtTime', () => {
    const p = { value: 0.4, setValueAtTime() {}, exponentialRampToValueAtTime() {} } as unknown as AudioParam;
    rampGain({ gain: p } as GainNode, 0.25, 1);
    expect(p.value).toBe(0.25);
  });

  it('never uses a linear ramp, so the music voice discriminator stays intact', () => {
    const { calls, p } = smoothParam();
    rampGain({ gain: p } as GainNode, 0.5, 0);
    expect(calls.some((c) => c[0] === 'linear')).toBe(false);
    expect(VOL_RAMP_S).toBeGreaterThan(0);
  });
});
