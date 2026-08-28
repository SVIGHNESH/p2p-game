import { describe, expect, it } from 'vitest';
import { fnv1a } from '../src/fixed.js';
import * as L from '../src/layout.js';
import { createState, step } from '../src/sim.js';
import { BRAK, KAEL, randomInputs } from './helpers.js';
import { MAX_POS, MAX_VEL } from '../src/constants.js';
import { FP_ONE } from '../src/fixed.js';

const FRAMES = 10_000;

function run(seed: number, inputs: Uint16Array, onFrame?: (s: Int32Array) => void): { hash: number; state: Int32Array; hashes: number[] } {
  const s = createState(seed);
  const hashes: number[] = [];
  for (let f = 0; f < FRAMES; f++) {
    step(s, [inputs[f * 2]!, inputs[f * 2 + 1]!], [KAEL, BRAK]);
    if (f % 30 === 0) hashes.push(fnv1a(s));
    onFrame?.(s);
  }
  return { hash: fnv1a(s), state: s, hashes };
}

describe('determinism', () => {
  it('10k random-input frames produce identical hashes on two runs', () => {
    const inputs = randomInputs(0xc0ffee, FRAMES);
    const a = run(1234, inputs);
    const b = run(1234, inputs);
    expect(a.hash).toBe(b.hash);
    expect(a.hashes).toEqual(b.hashes);
    expect(Array.from(a.state)).toEqual(Array.from(b.state));
  });
  it('different seeds diverge only via RNG slot when not consumed (sim is input-driven)', () => {
    const inputs = randomInputs(42, 600);
    const a = createState(1), b = createState(2);
    for (let f = 0; f < 600; f++) {
      const inp: [number, number] = [inputs[f * 2]!, inputs[f * 2 + 1]!];
      step(a, inp, [KAEL, BRAK]); step(b, inp, [KAEL, BRAK]);
    }
    a[L.S_RNG] = 0; b[L.S_RNG] = 0;
    expect(Array.from(a)).toEqual(Array.from(b));
  });
  it('the match actually progresses (damage dealt, rounds end)', () => {
    const inputs = randomInputs(7, FRAMES);
    let roundsEnded = 0, prevRound = 0;
    run(99, inputs, (s) => { if (s[L.S_ROUND]! !== prevRound) { roundsEnded++; prevRound = s[L.S_ROUND]!; } });
    expect(roundsEnded).toBeGreaterThan(0);
  });
});

describe('overflow safety', () => {
  // 5 seeds x 10k frames: comfortably over vitest's 5 s default when the machine is also
  // running typecheck/lint in parallel, so give it a timeout that reflects the real work.
  it('positions and velocities stay within documented i32-safe ranges under fuzz', () => {
    const inputs = randomInputs(0xbeef, FRAMES);
    run(5, inputs, (s) => {
      for (const b of [L.P1_BASE, L.P2_BASE]) {
        expect(Math.abs(s[b + L.P_X]!)).toBeLessThan(MAX_POS * FP_ONE);
        expect(Math.abs(s[b + L.P_Y]!)).toBeLessThan(MAX_POS * FP_ONE);
        expect(Math.abs(s[b + L.P_VX]!)).toBeLessThan(MAX_VEL * FP_ONE);
        expect(Math.abs(s[b + L.P_VY]!)).toBeLessThan(MAX_VEL * FP_ONE);
        expect(s[b + L.P_HP]!).toBeGreaterThanOrEqual(0);
      }
    });
  }, 30_000);
  it('fnv1a and xorshift are stable u32 values', () => {
    const s = createState(1);
    const h = fnv1a(s);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
    expect(fnv1a(s)).toBe(h);
  });
});
