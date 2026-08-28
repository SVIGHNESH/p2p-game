import { describe, expect, it } from 'vitest';
import { MAX_HP, PRE_ROUND_FRAMES, THROW_TECH_WINDOW } from '../src/constants.js';
import type { SimEvent } from '../src/events.js';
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

describe('buffered throw', () => {
  const THROW = I.IN_LP | I.IN_RP;
  // Plain RK is kael's roundhouse: 35 frames total, the longest plain-button recovery.
  const RK_TOTAL = (() => { const m = KAEL.moves[idx('roundhouse')]!; return m.startup + m.active + m.recovery; })();

  it('LP+RP pressed during attack recovery starts a throw on the first neutral frame', () => {
    const { s, tick } = fightReady(220);
    tick(I.IN_RK, 0);
    tick(0, 0, RK_TOTAL - 4);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Attack);
    tick(THROW, 0); // pressed inside the 4-frame buffer window before neutral
    tick(0, 0, 3);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Throwing);
  });

  it('LP+RP during blockstun throws on wake-up instead of dropping the press', () => {
    const { s, tick } = fightReady(220);
    s[L.P1_BASE + L.P_STATE] = PState.Blockstun;
    s[L.P1_BASE + L.P_STATE_T] = 0;
    s[L.P1_BASE + L.P_BLOCKSTUN] = 10;
    tick(0, 0, 7);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Blockstun);
    tick(THROW, 0);
    tick(0, 0, 3);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Throwing);
    expect(s[L.P1_BASE + L.P_BUF_MOVE]).toBe(-1); // sentinel consumed, not stuck
  });

  it('a buffered throw expires with the rest of the buffer', () => {
    const { s, tick } = fightReady(220);
    tick(I.IN_RK, 0);
    tick(THROW, 0); // pressed far too early
    tick(0, 0, RK_TOTAL);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Idle);
  });

  it('crouching LP+RP does not buffer a throw', () => {
    const { s, tick } = fightReady(220);
    tick(I.IN_RK, 0);
    tick(0, 0, RK_TOTAL - 4);
    tick(THROW | I.IN_DOWN, 0);
    tick(0, 0, 3);
    expect(s[L.P1_BASE + L.P_STATE]).not.toBe(PState.Throwing);
  });
});

describe('stun and knockdown input buffer', () => {
  /** Force P1 into grounded hitstun for `frames` frames. */
  function stun(s: Int32Array, frames: number): void {
    s[L.P1_BASE + L.P_STATE] = PState.Hitstun;
    s[L.P1_BASE + L.P_STATE_T] = 0;
    s[L.P1_BASE + L.P_HITSTUN] = frames;
  }

  it('a button pressed near the end of hitstun fires on the first actionable frame', () => {
    const { s, tick } = fightReady();
    stun(s, 10);
    tick(0, 0, 8);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Hitstun);
    tick(I.IN_RK, 0); // roundhouse, long enough to still be running when we look
    tick(0, 0, 4);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Attack);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('roundhouse'));
  });

  it('a press early in a long hitstun expires instead of firing on recovery', () => {
    const { s, tick } = fightReady();
    stun(s, 20);
    tick(I.IN_RK, 0);
    tick(0, 0, 24);
    expect(s[L.P1_BASE + L.P_STATE]).not.toBe(PState.Attack);
  });

  it('a throw pressed during hitstun fires on the first actionable frame', () => {
    const { s, tick } = fightReady(60);
    stun(s, 10);
    tick(0, 0, 8);
    tick(I.IN_LP | I.IN_RP, 0);
    tick(0, 0, 3);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Throwing);
  });

  it('a press during knockdown decays and does not survive the whole getup', () => {
    const { s, tick } = fightReady();
    s[L.P1_BASE + L.P_STATE] = PState.Knockdown;
    s[L.P1_BASE + L.P_STATE_T] = 0;
    tick(I.IN_RK, 0);
    tick(0, 0, 60);
    expect(s[L.P1_BASE + L.P_STATE]).not.toBe(PState.Attack);
  });
});

describe('throw tech leniency', () => {
  // Stage a grab directly: P2 is put in Thrown with a fresh tech window, so the test isolates the
  // tech decision from throw startup and from P2's own punch connecting.
  const staged = (p2Input: number, pressAge: number) => {
    const s = createState(1);
    const events: SimEvent[] = [];
    const tick = (a: number, b: number, n = 1) => { for (let i = 0; i < n; i++) step(s, [a, b], CH, (e) => events.push(e)); };
    tick(0, 0, PRE_ROUND_FRAMES);
    // Far apart so P2's punch whiffs and cannot interrupt anything.
    s[L.P1_BASE + L.P_X] = fp(300); s[L.P2_BASE + L.P_X] = fp(900);
    tick(0, p2Input); // the press
    tick(0, p2Input, pressAge); // ...and it is held for this many further frames
    s[L.P1_BASE + L.P_X] = fp(600); s[L.P2_BASE + L.P_X] = fp(660);
    s[L.P1_BASE + L.P_STATE] = PState.Throwing; s[L.P1_BASE + L.P_STATE_T] = 0;
    s[L.P2_BASE + L.P_STATE] = PState.Thrown; s[L.P2_BASE + L.P_STATE_T] = 0;
    s[L.P2_BASE + L.P_THROW_T] = THROW_TECH_WINDOW;
    tick(0, p2Input, 30);
    return { s, events };
  };

  it('a punch pressed just before the grab still techs while the button is held', () => {
    const { s, events } = staged(I.IN_LP, 1);
    expect(events.some((e) => e.type === 'tech')).toBe(true);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP);
  });

  it('a punch held from long before the grab does not tech', () => {
    const { s, events } = staged(I.IN_LP, 20);
    expect(events.some((e) => e.type === 'tech')).toBe(false);
    expect(s[L.P2_BASE + L.P_HP]).toBe(MAX_HP - KAEL.throwDamage);
  });
});

describe('cancel buffer', () => {
  /** Start kael's jab on P1 and pretend it connected, so the cancel window is open. */
  function jabConnected() {
    const { s, tick } = fightReady();
    tick(I.IN_LP, 0);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('jab'));
    s[L.P1_BASE + L.P_HIT_DONE] = 1;
    return { s, tick };
  }

  const jab = KAEL.moves[idx('jab')]!;
  const jabTotal = jab.startup + jab.active + jab.recovery;

  it('a cancel pressed before the window opens still cancels once it does', () => {
    const { s, tick } = jabConnected();
    // Jab is at t=1. Press RP now - the window only opens at cancelWindow[0].
    expect(jab.cancelWindow![0]).toBeGreaterThan(1);
    tick(I.IN_RP, 0, jab.cancelWindow![0]);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('straight'));
    expect(s[L.P1_BASE + L.P_STATE_T]).toBeLessThan(3);
  });

  it('a press older than the buffer window is not resurrected as a cancel', () => {
    const { s, tick } = fightReady();
    tick(I.IN_RP, 0); // whiffs at range; straight, not jab
    tick(0, 0, 40); // long past the buffer, back to neutral
    expect(s[L.P1_BASE + L.P_STATE]).not.toBe(PState.Attack);
    tick(I.IN_LP, 0);
    s[L.P1_BASE + L.P_HIT_DONE] = 1;
    tick(I.IN_LP, 0, jabTotal);
    expect(s[L.P1_BASE + L.P_STATE]).not.toBe(PState.Attack);
  });

  it('a buffered move the jab cannot cancel into waits for recovery instead', () => {
    const { s, tick } = jabConnected();
    // roundhouse (RK) is not in jab.cancelInto, so it must not fire inside the window.
    expect(jab.cancelInto).not.toContain('roundhouse');
    tick(I.IN_RK, 0, 2);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('jab'));
  });
});

describe('double-tap dash buffer', () => {
  /** Total frames of a whiffed kael roundhouse, from the press to the first actionable frame. */
  function roundhouseFrames(): number {
    const { s, tick } = fightReady();
    tick(I.IN_RK, 0);
    let n = 1;
    while (s[L.P1_BASE + L.P_STATE] === PState.Attack) { tick(0, 0); n++; }
    return n;
  }
  const rk = roundhouseFrames();

  /** Run a roundhouse, double-tap `dir` starting `lead` frames before it ends, report the state reached. */
  function tapDuringRecovery(dir: number, lead: number): number {
    const { s, tick } = fightReady();
    tick(I.IN_RK, 0);
    tick(0, 0, rk - lead);
    tick(dir, 0);
    tick(0, 0);
    tick(dir, 0);
    let reached = PState.Idle;
    for (let i = 0; i < lead + 4; i++) {
      tick(0, 0);
      const st = s[L.P1_BASE + L.P_STATE]!;
      if (st === PState.Dash || st === PState.Backdash) { reached = st; break; }
    }
    return reached;
  }

  it('a dash double-tapped during attack recovery fires on the first actionable frame', () => {
    expect(tapDuringRecovery(I.IN_RIGHT, 6)).toBe(PState.Dash);
  });

  it('the same works for a backdash', () => {
    expect(tapDuringRecovery(I.IN_LEFT, 6)).toBe(PState.Backdash);
  });

  it('a double-tap too early in the recovery expires instead of dashing late', () => {
    expect(tapDuringRecovery(I.IN_RIGHT, rk - 4)).toBe(PState.Idle);
  });

  it('a double-tap in neutral still dashes immediately', () => {
    const { s, tick } = fightReady();
    tick(I.IN_RIGHT, 0);
    tick(0, 0);
    tick(I.IN_RIGHT, 0);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Dash);
  });
});

describe('jump buffer', () => {
  /** Total frames of a whiffed kael roundhouse, from the press to the first actionable frame. */
  function roundhouseFrames(): number {
    const { s, tick } = fightReady();
    tick(I.IN_RK, 0);
    let n = 1;
    while (s[L.P1_BASE + L.P_STATE] === PState.Attack) { tick(0, 0); n++; }
    return n;
  }
  const rk = roundhouseFrames();

  /** Roundhouse, then tap-and-release up `lead` frames before recovery ends; true if P1 jumps. */
  function upDuringRecovery(lead: number, extra = 0): boolean {
    const { s, tick } = fightReady();
    tick(I.IN_RK, 0);
    tick(0, 0, rk - lead);
    tick(I.IN_UP | extra, 0); // tapped and released - never held into the actionable frame
    for (let i = 0; i < lead + 4; i++) {
      tick(0, 0);
      if (s[L.P1_BASE + L.P_STATE] === PState.Jump) return true;
    }
    return false;
  }

  it('an up tapped late in attack recovery jumps on the first actionable frame', () => {
    expect(upDuringRecovery(2)).toBe(true);
  });

  it('an up tapped too early in the recovery expires instead of jumping late', () => {
    expect(upDuringRecovery(rk - 4)).toBe(false);
  });

  it('a buffered attack still wins over a buffered jump', () => {
    const { s, tick } = fightReady();
    tick(I.IN_RK, 0);
    tick(0, 0, rk - 4);
    tick(I.IN_UP, 0);
    tick(I.IN_RP, 0);
    tick(0, 0, 4);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Attack);
    expect(s[L.P1_BASE + L.P_MOVE]).toBe(idx('straight'));
  });

  it('an up tapped just before landing jumps again immediately on landing', () => {
    const { s, tick } = fightReady();
    tick(I.IN_UP, 0);
    while (s[L.P1_BASE + L.P_Y]! > fp(20)) tick(0, 0);
    while (s[L.P1_BASE + L.P_Y]! > fp(4)) tick(0, 0);
    tick(I.IN_UP, 0);
    tick(0, 0, 4);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Jump);
    expect(s[L.P1_BASE + L.P_Y]!).toBeGreaterThan(0);
  });

  it('holding up through a jump does not re-jump on landing', () => {
    const { s, tick } = fightReady();
    tick(I.IN_UP, 0);
    for (let i = 0; i < 200; i++) {
      tick(I.IN_UP, 0);
      if (s[L.P1_BASE + L.P_Y] === 0) break;
    }
    tick(I.IN_UP, 0);
    expect(s[L.P1_BASE + L.P_STATE]).toBe(PState.Jump);
    // Landing with up still held does jump again (that is normal hold-to-jump), but only from a
    // grounded neutral frame - the buffer must not have queued a second one.
    expect(s[L.P1_BASE + L.P_JUMP_BUF]).toBe(0);
  });
});
