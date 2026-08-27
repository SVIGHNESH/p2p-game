import { describe, expect, it } from 'vitest';
import { MAX_HP, PRE_ROUND_FRAMES } from '../src/constants.js';
import type { SimEvent } from '../src/events.js';
import { fp } from '../src/fixed.js';
import * as I from '../src/input.js';
import * as L from '../src/layout.js';
import { PState } from '../src/layout.js';
import { createState, step } from '../src/sim.js';
import { KAEL, SABLE } from './helpers.js';

const CH = [SABLE, KAEL] as const;
const idx = (name: string) => SABLE.moves.findIndex((m) => m.name === name);

/** Sable is P1 facing right: forward = RIGHT. */
const D = I.IN_DOWN, DF = I.IN_DOWN | I.IN_RIGHT, F = I.IN_RIGHT, DB = I.IN_DOWN | I.IN_LEFT, B = I.IN_LEFT;

function fightReady(gap: number) {
  const s = createState(1);
  const events: SimEvent[] = [];
  const tick = (a: number, b: number, n = 1) => { for (let i = 0; i < n; i++) step(s, [a, b], CH, (e) => events.push(e)); };
  tick(0, 0, PRE_ROUND_FRAMES);
  s[L.P1_BASE + L.P_X] = fp(300); s[L.P2_BASE + L.P_X] = fp(300 + gap);
  return { s, events, tick };
}

describe('Sable (zoner)', () => {
  it('needle_shot (QCF + LP) is a fast projectile that connects at full screen', () => {
    const { s, events, tick } = fightReady(600);
    tick(D, 0, 2); tick(DF, 0, 2); tick(F, 0, 1);
    tick(F | I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('needle_shot'));
    tick(0, 0, 70);
    expect(events.find((e) => e.type === 'hit')?.player).toBe(0);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP - SABLE.moves[idx('needle_shot')]!.damage);
  });

  it('drift_orb (QCB + RP) and needle_shot can both be on screen at once', () => {
    const { s, tick } = fightReady(900);
    tick(D, 0, 2); tick(DB, 0, 2); tick(B, 0, 1);
    tick(B | I.IN_RP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('drift_orb'));
    while (s[L.P1_BASE + L.P_STATE] !== PState.Idle) tick(0, 0);
    tick(D, 0, 2); tick(DF, 0, 2); tick(F, 0, 1);
    tick(F | I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('needle_shot'));
    tick(0, 0, 20);
    const active = [0, 1].map((i) => s[L.PROJ_BASE + i * L.PROJ_SIZE + L.PR_ACTIVE]);
    expect(active).toEqual([1, 1]);
  });

  it('mist_veil (QCB + LK) knocks down up close and carries Sable backwards', () => {
    const { s, events, tick } = fightReady(60);
    const x0 = s[L.P1_BASE + L.P_X]!;
    tick(D, 0, 2); tick(DB, 0, 2); tick(B, 0, 1);
    tick(B | I.IN_LK, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('mist_veil'));
    tick(0, 0, 20);
    expect(events.find((e) => e.type === 'hit')?.player).toBe(0);
    expect(s[L.P1_BASE + L.P_X]!).toBeLessThan(x0);
  });

  it('burst is a projectile super that only fires below 25% HP', () => {
    const { s, tick } = fightReady(500);
    tick(I.IN_LK | I.IN_RK, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).not.toBe(idx('burst'));
    while (s[L.P1_BASE + L.P_STATE] !== PState.Idle) tick(0, 0);
    s[L.P1_BASE + L.P_HP] = 200;
    tick(0, 0, 2);
    tick(I.IN_LK | I.IN_RK, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('burst'));
    tick(0, 0, 80);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP - SABLE.moves[idx('burst')]!.damage);
  });
});
