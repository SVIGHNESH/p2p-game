import { describe, expect, it } from 'vitest';
import { KO_SLOWMO_FRAMES, PRE_ROUND_FRAMES, MAX_HP } from '../src/constants.js';
const C = { KO_SLOWMO_FRAMES };
import type { SimEvent } from '../src/events.js';
import { fp } from '../src/fixed.js';
import * as I from '../src/input.js';
import * as L from '../src/layout.js';
import { PState } from '../src/layout.js';
import { createState, step } from '../src/sim.js';
import { BRAK, KAEL } from './helpers.js';

const CH = [KAEL, BRAK] as const;

function fightReady(): { s: Int32Array; events: SimEvent[]; tick: (a: number, b: number, n?: number) => void } {
  const s = createState(1);
  const events: SimEvent[] = [];
  const tick = (a: number, b: number, n = 1) => { for (let i = 0; i < n; i++) step(s, [a, b], CH, (e) => events.push(e)); };
  tick(0, 0, PRE_ROUND_FRAMES);
  // Put players in jab range.
  s[L.P1_BASE + L.P_X] = fp(600); s[L.P2_BASE + L.P_X] = fp(660);
  return { s, events, tick };
}

describe('hit resolution', () => {
  it('jab connects, deals full damage on first hit, and applies hitstun + hitstop', () => {
    const { s, events, tick } = fightReady();
    tick(I.IN_LP, 0); // press
    tick(0, 0, 3); // startup 4 -> active at t=5
    tick(0, 0, 2);
    const hit = events.find((e) => e.type === 'hit');
    expect(hit).toBeDefined();
    expect(hit!.data).toBe(KAEL.moves[0]!.damage);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP - KAEL.moves[0]!.damage);
    expect(s[L.P2_BASE + L.P_STATE]).toBe(PState.Hitstun);
    expect(s[L.S_HITSTOP]).toBeGreaterThan(0);
  });
  it('holding back blocks a high, entering blockstun with chip-free damage', () => {
    const { s, events, tick } = fightReady();
    // P2 faces left (P1 is to the left), so "back" for P2 is RIGHT.
    tick(I.IN_LP, I.IN_RIGHT);
    tick(0, I.IN_RIGHT, 8);
    expect(events.some((e) => e.type === 'block')).toBe(true);
    expect(events.some((e) => e.type === 'hit')).toBe(false);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP);
  });
  it('a low hits a standing blocker', () => {
    const { events, tick } = fightReady();
    tick(I.IN_DOWN | I.IN_LK, I.IN_RIGHT);
    tick(I.IN_DOWN, I.IN_RIGHT, 12);
    expect(events.some((e) => e.type === 'hit')).toBe(true);
  });
  it('a high whiffs on a croucher', () => {
    const { events, tick } = fightReady();
    tick(0, I.IN_DOWN, 2);
    tick(I.IN_LP, I.IN_DOWN);
    tick(0, I.IN_DOWN, 16);
    expect(events.some((e) => e.type === 'whiff')).toBe(true);
    expect(events.some((e) => e.type === 'hit')).toBe(false);
  });
  it('an air normal (mid) still connects on a croucher', () => {
    const { s, events, tick } = fightReady();
    s[L.P2_BASE + L.P_X] = fp(640);
    tick(I.IN_UP, I.IN_DOWN, 2); // P1 jumps, P2 crouches
    let hit = false;
    for (let f = 0; f < 60 && !hit; f++) {
      tick(f % 2 ? I.IN_RK : 0, I.IN_DOWN); // fresh press every other frame while airborne
      hit = events.some((e) => e.type === 'hit');
    }
    expect(hit).toBe(true);
    expect(s[L.P2_BASE + L.P_HP]).toBeLessThan(MAX_HP);
  });
  it('damage scales down across a juggle and hitstun decays', () => {
    const { s, tick } = fightReady();
    // Manually simulate combo bookkeeping via repeated launcher-then-air-hits would be long; instead check scaling table by forcing combo count.
    s[L.P2_BASE + L.P_COMBO] = 4;
    tick(I.IN_LP, 0); tick(0, 0, 6);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP - Math.floor(KAEL.moves[0]!.damage * 50 / 100));
    expect(s[L.P2_BASE + L.P_HITSTUN]).toBe(KAEL.moves[0]!.hitstun - 1);
  });
  it('throw connects when in range and unteched, and can be teched with LP', () => {
    {
      const { s, events, tick } = fightReady();
      tick(I.IN_LP | I.IN_RP, 0);
      tick(0, 0, 30);
      expect(events.some((e) => e.type === 'throw')).toBe(true);
      expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP - KAEL.throwDamage);
    }
    {
      const { s, events, tick } = fightReady();
      tick(I.IN_LP | I.IN_RP, 0);
      tick(0, 0, KAEL.throwStartup + 1);
      expect(s[L.P2_BASE + L.P_STATE]).toBe(PState.Thrown);
      tick(0, I.IN_LP, 2);
      expect(events.some((e) => e.type === 'tech')).toBe(true);
      expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP);
    }
  });
  it('KO ends the round and awards a win', () => {
    const { s, events, tick } = fightReady();
    s[L.P2_BASE + L.P_HP] = 10;
    tick(I.IN_LP, 0); tick(0, 0, 8);
    expect(events.some((e) => e.type === 'ko')).toBe(true);
    expect(s[L.S_PHASE]).toBe(L.Phase.RoundEnd);
    expect(s[L.S_P1_WINS]).toBe(1);
  });
  it('players cannot pass through each other and stay inside the stage', () => {
    const { s, tick } = fightReady();
    tick(I.IN_RIGHT, I.IN_LEFT, 300);
    expect(s[L.P1_BASE + L.P_X]).toBeLessThan(s[L.P2_BASE + L.P_X]!);
    tick(I.IN_LEFT, I.IN_LEFT, 600);
    expect(s[L.P1_BASE + L.P_X]).toBeGreaterThanOrEqual(fp(40));
  });
});

describe('KO slow-mo', () => {
  it('advances the world every other frame for KO_SLOWMO_FRAMES after a KO, then at full speed', () => {
    const { s, tick } = fightReady();
    s[L.P2_BASE + L.P_HP] = 10;
    tick(I.IN_LP, 0); tick(0, 0, 8);
    expect(s[L.S_PHASE]).toBe(L.Phase.RoundEnd);
    expect(s[L.S_KO_SLOWMO]).toBe(1);
    const stateT = (p: number) => s[L.pbase(p as 0 | 1) + L.P_STATE_T]!;
    // Inside the window: the KO'd player's state timer grows by 1 per 2 sim frames.
    tick(0, 0, 1); // to an even phase frame
    const t0 = stateT(1), y0 = s[L.P2_BASE + L.P_Y]!;
    tick(0, 0, 2);
    expect(stateT(1)).toBe(t0 + 1);
    expect(s[L.P2_BASE + L.P_Y]).not.toBe(y0);
    // Past the window: full speed.
    while (s[L.S_PHASE_T]! <= C.KO_SLOWMO_FRAMES) tick(0, 0, 1);
    const t1 = stateT(1);
    tick(0, 0, 2);
    expect(stateT(1)).toBe(t1 + 2);
  });
  it('does not slow a time-over round', () => {
    const { s, tick } = fightReady();
    s[L.S_TIMER] = 1;
    tick(0, 0, 1);
    expect(s[L.S_PHASE]).toBe(L.Phase.RoundEnd);
    expect(s[L.S_KO_SLOWMO]).toBe(0);
  });
});
