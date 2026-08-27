import { describe, expect, it } from 'vitest';
import { createState, step, IN_DOWN, IN_LEFT, IN_LP, IN_RIGHT, MAX_HP, ROUND_FRAMES, P1_BASE, P2_BASE, P_HP, P_STATE, S_TIMER, S_PHASE, parseCharacter, type Chars, type SimEvent } from '@gamep2p/sim';
import { REFILL_AFTER, Training } from '../src/worker/training.js';
import { CHARACTERS } from '../src/match.js';

const chars: Chars = [parseCharacter(CHARACTERS['kael']), parseCharacter(CHARACTERS['brak'])];

/** Run `n` frames with the given P1 input through the training wrapper; returns the frame P2 first took damage, if any. */
function run(t: Training, s: Int32Array, n: number, p1: number): number {
  let hit = -1;
  for (let i = 0; i < n; i++) {
    const inputs = t.before(s, [p1, 0]);
    step(s, inputs, chars, () => {});
    t.after(s);
    if (hit < 0 && s[P2_BASE + P_HP]! < MAX_HP) hit = i;
  }
  return hit;
}

describe('training rules', () => {
  it('pins the clock and refills health only after both fighters sit in neutral', () => {
    const t = new Training();
    const s = createState(1);
    run(t, s, 500, IN_RIGHT); // pre-round + walk in until the pushboxes meet
    expect(s[S_TIMER]).toBeGreaterThanOrEqual(ROUND_FRAMES - 1); // pinned before each step, decremented once inside it
    expect(s[S_PHASE]).toBe(1);
    // Hold the jab until it lands, then drop the input.
    let hitAt = -1;
    for (let i = 0; i < 120 && hitAt < 0; i++) hitAt = run(t, s, 1, i % 2 ? IN_LP : 0) < 0 ? -1 : i;
    expect(hitAt).toBeGreaterThanOrEqual(0);
    const hp = s[P2_BASE + P_HP]!;
    expect(hp).toBeLessThan(MAX_HP);
    // Damage sticks while stun/recovery play out and for REFILL_AFTER neutral frames after.
    let f = 0;
    while (t.neutralFrames < REFILL_AFTER) { run(t, s, 1, 0); f++; expect(s[P2_BASE + P_HP]).toBe(hp); }
    expect(f).toBeGreaterThan(REFILL_AFTER);
    run(t, s, 1, 0);
    expect(s[P2_BASE + P_HP]).toBe(MAX_HP);
    expect(s[P1_BASE + P_HP]).toBe(MAX_HP);
  });

  it('synthesises the dummy input per mode and hands P2 back in manual', () => {
    const t = new Training();
    const s = createState(1);
    run(t, s, 100, 0);
    expect(t.before(s, [0, IN_LP])[1]).toBe(0);
    t.dummy = 'crouch';
    expect(t.before(s, [0, 0])[1]).toBe(IN_DOWN);
    t.dummy = 'block'; // P2 starts on the right facing left, so "away" is right
    expect(t.before(s, [0, 0])[1]).toBe(IN_RIGHT);
    t.dummy = 'crouch-block';
    expect(t.before(s, [0, 0])[1]).toBe(IN_RIGHT | IN_DOWN);
    t.dummy = 'manual';
    expect(t.before(s, [0, IN_LEFT | IN_LP])[1]).toBe(IN_LEFT | IN_LP);
  });

  it('blocking dummy takes no damage from a standing jab', () => {
    const t = new Training();
    t.dummy = 'block';
    const s = createState(1);
    run(t, s, 500, IN_RIGHT);
    let hit = -1, blocked = false;
    for (let i = 0; i < 120 && hit < 0; i++) {
      hit = run(t, s, 1, i % 2 ? IN_LP : 0);
      if (s[P2_BASE + P_STATE] === 6) blocked = true; // Blockstun
    }
    expect(hit).toBe(-1);
    expect(blocked).toBe(true);
  });
});

describe('training frame advantage', () => {
  /** Walk P1 into range, then tap LP until it connects; returns the events of the connecting frame's measurement. */
  function landJab(t: Training, s: Int32Array): void {
    for (let i = 0; i < 500; i++) { step(s, t.before(s, [IN_RIGHT, 0]), chars, () => {}); t.after(s, []); }
    for (let i = 0; i < 120 && t.advantageSeq === 0; i++) {
      const ev: SimEvent[] = [];
      step(s, t.before(s, [i % 2 ? IN_LP : 0, 0]), chars, (e) => ev.push(e));
      t.after(s, ev);
      // Keep stepping without input until both sides are free again.
      for (let j = 0; j < 90 && ev.length && t.advantageSeq === 0; j++) { const e2: SimEvent[] = []; step(s, t.before(s, [0, 0]), chars, (e) => e2.push(e)); t.after(s, e2); }
    }
  }

  it('measures hit advantage as hitstun minus the attacker\'s remaining recovery', () => {
    const t = new Training();
    const s = createState(1);
    expect(t.advantage).toBeNull();
    landJab(t, s);
    expect(t.advantageSeq).toBe(1);
    const jab = chars[0].moves.find((m) => m.hitstun > 0 && m.startup <= 5)!;
    // The jab connects on its first active frame: the attacker still owes active-1 + recovery frames, the defender hitstun.
    expect(t.advantage).toBe(jab.hitstun - (jab.active - 1 + jab.recovery));
  });

  it('reports block advantage from P1\'s point of view and is lower than on hit', () => {
    const hit = new Training();
    const sh = createState(1);
    landJab(hit, sh);
    const t = new Training();
    t.dummy = 'block';
    const s = createState(1);
    landJab(t, s);
    expect(t.advantageSeq).toBe(1);
    expect(t.advantage!).toBeLessThanOrEqual(hit.advantage!);
  });
});
