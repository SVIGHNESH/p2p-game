import { describe, expect, it } from 'vitest';
import { PRE_ROUND_FRAMES } from '../src/constants.js';
import { fp } from '../src/fixed.js';
import * as I from '../src/input.js';
import * as L from '../src/layout.js';
import { PState } from '../src/layout.js';
import { createState, step } from '../src/sim.js';
import { BRAK, KAEL } from './helpers.js';

const CH = [KAEL, BRAK] as const;
const idx = (name: string) => KAEL.moves.findIndex((m) => m.name === name);

function fightReady(gap = 200) {
  const s = createState(1);
  const tick = (a: number, b: number, n = 1) => { for (let i = 0; i < n; i++) step(s, [a, b], CH, () => {}); };
  tick(0, 0, PRE_ROUND_FRAMES);
  s[L.P1_BASE + L.P_X] = fp(600); s[L.P2_BASE + L.P_X] = fp(600 + gap);
  return { s, tick };
}

/** Frames P1 spends airborne after a neutral jump, measured with an empty input. */
function airborneFrames(): number {
  const { s, tick } = fightReady();
  tick(I.IN_UP, 0);
  let n = 0;
  while (s[L.P1_BASE + L.P_Y]! > 0) { tick(0, 0); n++; }
  return n;
}

describe('landing input buffer', () => {
  const air = airborneFrames();

  it('a ground button pressed just before landing fires on the first grounded frame', () => {
    const { s, tick } = fightReady();
    tick(I.IN_UP, 0);
    tick(0, 0, air - 2);
    expect(s[L.P1_BASE + L.P_Y]).toBeGreaterThan(0);
    tick(I.IN_RP, 0); // no air move on RP, so this used to be dropped entirely
    tick(0, 0, 3);
    expect(s[L.P1_BASE + L.P_Y]).toBe(0);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Attack);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('straight'));
  });

  it('a press early in the jump expires and does not fire on landing', () => {
    const { s, tick } = fightReady();
    tick(I.IN_UP, 0);
    tick(I.IN_RP, 0);
    tick(0, 0, air + 2);
    expect(s[L.P1_BASE + L.P_STATE]).not.toBe(PState.Attack);
  });

  it('a button pressed during an air attack still fires on landing', () => {
    const { s, tick } = fightReady();
    tick(I.IN_UP, 0);
    tick(0, 0, air - 6);
    tick(I.IN_RK, 0); // air_kick, still active as P1 lands
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('air_kick'));
    tick(I.IN_RK, 0, 3);
    tick(I.IN_RK | I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('air_kick'));
    tick(I.IN_RK, 0, 4);
    expect(s[L.P1_BASE + L.P_Y]).toBe(0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('jab'));
  });

  it('an air move still takes priority over the landing buffer', () => {
    const { s, tick } = fightReady();
    tick(I.IN_UP, 0);
    tick(I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('air_punch'));
  });
});
