import { describe, expect, it } from 'vitest';
import { createState, fp, IN_DOWN, IN_LEFT, IN_LP, IN_RIGHT, IN_RP, P1_BASE, P2_BASE, P_STATE, P_STATE_T, P_X, S_PHASE } from '@gamep2p/sim';
import { APPROACH_RANGE, ATTACK_RANGE, Cpu } from '../src/worker/cpu.js';

const FIGHT = 1;
const ATTACK = 4; // PState.Attack
const HITSTUN = 5;

function fight(p1x: number, p2x: number): Int32Array {
  const s = createState(1);
  s[S_PHASE] = FIGHT;
  s[P1_BASE + P_X] = fp(p1x);
  s[P2_BASE + P_X] = fp(p2x);
  return s;
}

/** Collect the CPU's inputs over n frames of a frozen state. */
function run(cpu: Cpu, s: Int32Array, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(cpu.step(s, 1));
  return out;
}

describe('Cpu', () => {
  it('is silent outside the Fight phase', () => {
    const s = fight(400, 880);
    s[S_PHASE] = 0;
    expect(run(new Cpu(), s, 30).every((m) => m === 0)).toBe(true);
  });

  it('walks toward a distant opponent', () => {
    const s = fight(200, 1000);
    const masks = run(new Cpu(), s, 120);
    const toward = masks.filter((m) => m & IN_LEFT).length;
    expect(toward).toBeGreaterThan(masks.length * 0.6);
    expect(masks.filter((m) => m & IN_RIGHT).length).toBe(0);
  });

  it('walks toward from the other side too', () => {
    const s = fight(1000, 200);
    expect(run(new Cpu(), s, 120).filter((m) => m & IN_RIGHT).length).toBeGreaterThan(60);
  });

  it('attacks when the opponent is in range', () => {
    const s = fight(400, 400 + ATTACK_RANGE - 10);
    const masks = run(new Cpu(), s, 240);
    expect(masks.some((m) => m & (IN_LP | IN_RP))).toBe(true);
  });

  it('holds away from an incoming attack instead of pressing buttons', () => {
    const s = fight(400, 460);
    s[P1_BASE + P_STATE] = ATTACK;
    s[P1_BASE + P_STATE_T] = 2;
    const masks = run(new Cpu(), s, 60);
    expect(masks.every((m) => (m & IN_RIGHT) !== 0)).toBe(true);
    expect(masks.some((m) => m & (IN_LP | IN_RP))).toBe(false);
    expect(masks.some((m) => m & IN_DOWN)).toBe(true); // mixes in crouch block
  });

  it('does not press buttons while it is in hitstun', () => {
    const s = fight(400, 460);
    s[P2_BASE + P_STATE] = HITSTUN;
    expect(run(new Cpu(), s, 60).every((m) => (m & (IN_LP | IN_RP)) === 0)).toBe(true);
  });

  it('is deterministic for a given seed', () => {
    const s = fight(400, 470);
    const a = run(new Cpu(7), s, 200);
    const b = run(new Cpu(7), s, 200);
    expect(a).toEqual(b);
  });

  it('produces a different stream from a different seed', () => {
    const s = fight(400, 470);
    expect(run(new Cpu(7), s, 200)).not.toEqual(run(new Cpu(99), s, 200));
  });

  it('never holds left and right at once', () => {
    const s = fight(400, 400 + APPROACH_RANGE - 20);
    expect(run(new Cpu(3), s, 300).some((m) => (m & IN_LEFT) && (m & IN_RIGHT))).toBe(false);
  });

  it('rate-limits attacks rather than mashing every frame', () => {
    const s = fight(400, 460);
    const masks = run(new Cpu(11), s, 300);
    const presses = masks.filter((m) => m & (IN_LP | IN_RP)).length;
    expect(presses).toBeLessThan(120);
  });
});
