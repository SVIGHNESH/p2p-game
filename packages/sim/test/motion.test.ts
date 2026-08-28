import { describe, expect, it } from 'vitest';
import { MAX_HP, MOTION_WINDOW, PRE_ROUND_FRAMES } from '../src/constants.js';
import type { SimEvent } from '../src/events.js';
import { fp } from '../src/fixed.js';
import * as I from '../src/input.js';
import * as L from '../src/layout.js';
import { PState } from '../src/layout.js';
import { createState, step } from '../src/sim.js';
import { BRAK, KAEL } from './helpers.js';

const CH = [KAEL, BRAK] as const;
const idx = (name: string, ch = KAEL) => ch.moves.findIndex((m) => m.name === name);

function fightReady(gap = 60) {
  const s = createState(1);
  const events: SimEvent[] = [];
  const tick = (a: number, b: number, n = 1) => { for (let i = 0; i < n; i++) step(s, [a, b], CH, (e) => events.push(e)); };
  tick(0, 0, PRE_ROUND_FRAMES);
  s[L.P1_BASE + L.P_X] = fp(600); s[L.P2_BASE + L.P_X] = fp(600 + gap);
  return { s, events, tick };
}

/** P1 faces right, so forward = RIGHT. */
const D = I.IN_DOWN, DF = I.IN_DOWN | I.IN_RIGHT, F = I.IN_RIGHT, DB = I.IN_DOWN | I.IN_LEFT, B = I.IN_LEFT;

describe('motion inputs', () => {
  it('down, downforward, forward + LP fires the QCF special instead of the LP normal', () => {
    const { s, tick } = fightReady(200);
    tick(D, 0, 3); tick(DF, 0, 3); tick(F, 0, 2);
    tick(F | I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Attack);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('blitz_rush'));
  });

  it('a plain forward + LP without the motion stays a normal', () => {
    const { s, tick } = fightReady(200);
    tick(F, 0, 4);
    tick(F | I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('dash_elbow'));
  });

  it('the motion expires after MOTION_WINDOW frames', () => {
    const { s, tick } = fightReady(200);
    tick(D, 0, 2); tick(DF, 0, 2); tick(F, 0, 1);
    tick(0, 0, MOTION_WINDOW);
    tick(I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('jab'));
  });

  it('one motion feeds one special: a second press right after is the normal again', () => {
    const { s, tick } = fightReady(200);
    tick(D, 0, 2); tick(DF, 0, 2); tick(F, 0, 1);
    tick(I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('blitz_rush'));
    for (let i = 0; i < 80 && s[L.P1_BASE + L.P_STATE] !== PState.Idle; i++) tick(0, 0);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Idle);
    tick(I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('jab'));
  });

  it('forward, down, downforward + RP is the launcher and it launches', () => {
    const { s, events, tick } = fightReady(50);
    tick(F, 0, 2); tick(D, 0, 2); tick(DF, 0, 1);
    tick(DF | I.IN_RP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('rising_dragon'));
    tick(0, 0, 20);
    expect(events.some((e) => e.type === 'hit')).toBe(true);
    expect(s[L.P2_BASE + L.P_Y]).toBeGreaterThan(0);
  });

  it('down, downback, back + LK fires the QCB special (back motions read relative to facing)', () => {
    const { s, tick } = fightReady(200);
    tick(D, 0, 2); tick(DB, 0, 2); tick(B, 0, 2);
    tick(B | I.IN_LK, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('tornado_kick'));
  });

  it('a motion half-entered before a crossup still completes with the same physical directions', () => {
    const { s, tick } = fightReady(200);
    // Physically down, then down+right, while P1 faces right.
    tick(D, 0, 2); tick(DF, 0, 2);
    s[L.P2_BASE + L.P_X] = fp(400);
    tick(0, 0);
    expect(s[L.P1_BASE + L.P_FACING]).toBe(-1);
    // Finishing the same physical quarter-circle with RIGHT reads as d, db, b on the new side.
    tick(I.IN_RIGHT, 0);
    tick(I.IN_RIGHT | I.IN_LK, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('tornado_kick'));
  });

  it('a crossup turns a stored quarter-circle-forward into the quarter-circle-back move', () => {
    const { s, tick } = fightReady(200);
    // A full QCF (physically down, down-right, right) while facing right.
    tick(D, 0, 2); tick(DF, 0, 2); tick(F, 0, 2);
    s[L.P2_BASE + L.P_X] = fp(400);
    tick(0, 0);
    expect(s[L.P1_BASE + L.P_FACING]).toBe(-1);
    // Those same physical directions are now away from the opponent, so LK is the QCB special.
    tick(I.IN_LK, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('tornado_kick'));
  });

  it("Brak's QCF + RP spawns a projectile that travels and hits", () => {
    const s = createState(1);
    const events: SimEvent[] = [];
    const tick = (a: number, b: number, n = 1) => { for (let i = 0; i < n; i++) step(s, [a, b], CH, (e) => events.push(e)); };
    tick(0, 0, PRE_ROUND_FRAMES);
    // P2 (Brak) faces left: forward = LEFT.
    s[L.P1_BASE + L.P_X] = fp(300); s[L.P2_BASE + L.P_X] = fp(700);
    const d = I.IN_DOWN, df = I.IN_DOWN | I.IN_LEFT, f = I.IN_LEFT;
    tick(0, d, 2); tick(0, df, 2); tick(0, f, 1);
    tick(0, f | I.IN_RP);
    expect(s[L.P2_BASE + L.P_MOVE]).toBe(idx('boulder_toss', BRAK));
    tick(0, 0, 30);
    expect(s[L.PROJ_BASE + L.PR_ACTIVE]).toBe(1);
    tick(0, 0, 60);
    const hit = events.find((e) => e.type === 'hit');
    expect(hit?.player).toBe(1);
    expect(s[L.P1_BASE + L.P_HP]).toBe(MAX_HP - BRAK.moves[idx('boulder_toss', BRAK)]!.damage);
  });
});
