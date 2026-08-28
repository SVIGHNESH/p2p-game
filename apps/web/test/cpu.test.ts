import { describe, expect, it } from 'vitest';
import { createState, fp, IN_DOWN, IN_LEFT, IN_LK, IN_LP, IN_RIGHT, IN_RK, IN_RP, MAX_HP, P1_BASE, P2_BASE, parseCharacter, P_HP, P_MOVE, PR_ACTIVE, PR_OWNER, PR_VX, PR_X, PROJ_BASE, P_STATE, P_STATE_T, P_X, P_Y, S_PHASE, step, type Character } from '@gamep2p/sim';
import kaelJson from '@gamep2p/sim/characters/kael.json';
import brakJson from '@gamep2p/sim/characters/brak.json';
import { AIR_ATTACK_RANGE, incomingLevel, ANTI_AIR_RANGE, APPROACH_RANGE, ATTACK_RANGE, CPU_TUNING, Cpu, dirMask, PROJ_BLOCK_RANGE, THROW_RANGE } from '../src/worker/cpu.js';

const KAEL: Character = parseCharacter(kaelJson);
const BRAK: Character = parseCharacter(brakJson);

/** Names of the moves P2 started over `n` frames of a real sim with the CPU driving P2. */
function simRun(cpu: Cpu, chars: [Character, Character], n: number, p2Hp = MAX_HP): string[] {
  const s = createState(1);
  s[S_PHASE] = FIGHT;
  s[P1_BASE + P_X] = fp(560);
  s[P2_BASE + P_X] = fp(720);
  s[P2_BASE + P_HP] = p2Hp;
  const names: string[] = [];
  let prev = -1;
  for (let i = 0; i < n; i++) {
    const m = cpu.step(s, 1);
    step(s, [0, m], chars);
    // P1 never acts, so P2 can only lose HP to the round timer; keep it armed for super tests.
    s[P2_BASE + P_HP] = p2Hp;
    const cur = s[P2_BASE + P_STATE] === ATTACK ? s[P2_BASE + P_MOVE]! : -1;
    if (cur >= 0 && cur !== prev) names.push(chars[1].moves[cur]!.name);
    prev = cur;
  }
  return names;
}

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
  it('blocks an incoming projectile instead of walking into it', () => {
    // P1 (owner 0) fires from the left at a CPU standing on the right, well outside poke range.
    const s = fight(400, 400 + APPROACH_RANGE - 20);
    s[PROJ_BASE + PR_ACTIVE] = 1;
    s[PROJ_BASE + PR_OWNER] = 0;
    s[PROJ_BASE + PR_X] = fp(400 + PROJ_BLOCK_RANGE - 40);
    s[PROJ_BASE + PR_VX] = fp(7);
    const masks = run(new Cpu(4, 'normal'), s, 200);
    // Away is IN_RIGHT here (opponent is to the left), and blocking is standing: never crouch.
    expect(masks.every((m) => (m & IN_RIGHT) !== 0)).toBe(true);
    expect(masks.every((m) => (m & IN_DOWN) === 0)).toBe(true);
    // Without the projectile the same state has it walking in instead.
    s[PROJ_BASE + PR_ACTIVE] = 0;
    expect(run(new Cpu(4, 'normal'), s, 200).some((m) => (m & IN_LEFT) !== 0)).toBe(true);
  });

  it('ignores its own projectiles and ones travelling away', () => {
    const s = fight(400, 400 + APPROACH_RANGE - 20);
    s[PROJ_BASE + PR_ACTIVE] = 1;
    s[PROJ_BASE + PR_OWNER] = 1; // the CPU's own shot
    s[PROJ_BASE + PR_X] = fp(400 + PROJ_BLOCK_RANGE - 40);
    s[PROJ_BASE + PR_VX] = fp(7);
    expect(run(new Cpu(4, 'normal'), s, 200).some((m) => (m & IN_LEFT) !== 0)).toBe(true);
    // An enemy projectile that has already passed the CPU (moving further right) is no threat.
    s[PROJ_BASE + PR_OWNER] = 0;
    s[PROJ_BASE + PR_X] = fp(400 + APPROACH_RANGE + 10);
    expect(run(new Cpu(4, 'normal'), s, 200).some((m) => (m & IN_LEFT) !== 0)).toBe(true);
  });

  it('actually blocks a fireball in the sim rather than eating it', () => {
    // BRAK's boulder_toss against a CPU that has no character of its own, so the only thing that can
    // save its HP is holding back at the right moment.
    const s = createState(1);
    s[S_PHASE] = FIGHT;
    s[P1_BASE + P_X] = fp(300);
    s[P2_BASE + P_X] = fp(700);
    const cpu = new Cpu(11, 'normal');
    // P1 rolls the quarter-circle then presses RP; the CPU only ever sees the projectile.
    const script = [IN_DOWN, IN_DOWN, IN_DOWN | IN_RIGHT, IN_DOWN | IN_RIGHT, IN_RIGHT, IN_RIGHT, IN_RP, IN_RP];
    for (let i = 0; i < 240; i++) step(s, [script[i] ?? 0, cpu.step(s, 1)], [BRAK, BRAK]);
    expect(s[P2_BASE + P_HP]).toBe(MAX_HP);
  });

});

describe('Cpu difficulty', () => {
  /** Attacks the CPU starts over n frames of a frozen in-range state. */
  function attacks(difficulty: 'easy' | 'normal' | 'hard', frames = 600): number {
    const s = fight(500, 500 + THROW_RANGE + 20);
    const cpu = new Cpu(7, difficulty);
    let n = 0, prev = 0;
    for (let i = 0; i < frames; i++) {
      const m = cpu.step(s, 1);
      if ((m & (IN_LP | IN_RP)) && !(prev & (IN_LP | IN_RP))) n++;
      prev = m;
    }
    return n;
  }

  it('tunes reaction, cooldown and throw rate per difficulty', () => {
    expect(CPU_TUNING.easy.react).toBeGreaterThan(CPU_TUNING.normal.react);
    expect(CPU_TUNING.hard.react).toBeLessThan(CPU_TUNING.normal.react);
    expect(CPU_TUNING.hard.cooldown).toBeLessThan(CPU_TUNING.normal.cooldown);
    expect(CPU_TUNING.easy.block).toBeLessThan(100);
    expect(CPU_TUNING.normal.block).toBe(100);
  });

  it('defaults to the normal tuning, which is what the training dummy always used', () => {
    const s = fight(300, 700);
    expect(run(new Cpu(5), s, 200)).toEqual(run(new Cpu(5, 'normal'), s, 200));
  });

  it('attacks more often the harder it is', () => {
    expect(attacks('hard')).toBeGreaterThan(attacks('normal'));
    expect(attacks('normal')).toBeGreaterThan(attacks('easy'));
  });

  it('lets attacks through on easy but never on normal', () => {
    const s = fight(500, 500 + ATTACK_RANGE - 10);
    s[P1_BASE + P_STATE] = ATTACK;
    s[P1_BASE + P_STATE_T] = 2;
    // The CPU is P2 standing to the right of P1, so blocking away is IN_RIGHT.
    const blocked = (d: 'easy' | 'normal') => run(new Cpu(11, d), s, 300).filter((m) => m & IN_RIGHT).length;
    expect(blocked('normal')).toBe(300);
    expect(blocked('easy')).toBeLessThan(300);
  });

  it('performs its character\'s motion specials in a real sim', () => {
    const names = simRun(new Cpu(9, 'hard', KAEL), [KAEL, KAEL], 600);
    const specials = KAEL.moves.filter((m) => m.motion.length > 0).map((m) => m.name);
    expect(names.some((n) => specials.includes(n))).toBe(true);
  });

  it('mirrors the motion for a CPU standing on the left', () => {
    // Same quarter-circle, opposite facing: the absolute direction bits have to flip or the sim
    // reads it as a back-charge and nothing comes out.
    expect(dirMask('downforward', 1)).toBe(IN_DOWN | IN_RIGHT);
    expect(dirMask('downforward', -1)).toBe(IN_DOWN | IN_LEFT);
    expect(dirMask('back', -1)).toBe(IN_RIGHT);
    expect(dirMask('neutral', 1)).toBe(0);
  });

  it('never presses a special button without the motion in front of it', () => {
    const cpu = new Cpu(4, 'hard', BRAK);
    const s = fight(560, 700);
    const masks = run(cpu, s, 400);
    for (let i = 0; i < masks.length; i++) {
      // goring_charge is back,forward + LP; a lone LP here would be the normal, which is fine -
      // what must never happen is a queued press arriving with an empty history behind it.
      if ((masks[i]! & (IN_LP | IN_RP)) === 0) continue;
      expect(masks.slice(Math.max(0, i - 24), i).some((m) => m & (IN_LEFT | IN_RIGHT | IN_DOWN))).toBe(true);
    }
  });

  it('fires the desperation super only once it is armed', () => {
    const sup = KAEL.moves.find((m) => m.requiresHpBelowPct !== undefined)!;
    const armed = simRun(new Cpu(3, 'hard', KAEL), [KAEL, KAEL], 1800, Math.floor((MAX_HP * sup.requiresHpBelowPct!) / 100));
    expect(armed).toContain(sup.name);
    const healthy = simRun(new Cpu(3, 'hard', KAEL), [KAEL, KAEL], 1800, MAX_HP);
    expect(healthy).not.toContain(sup.name);
  });

  it('drops a motion in progress when it is interrupted', () => {
    const cpu = new Cpu(5, 'hard', KAEL);
    const s = fight(560, 700);
    // Run until a motion is queued (a direction-only frame followed by more queued frames), then
    // put the CPU in hitstun: the leftover button press must not surface on wake-up.
    for (let i = 0; i < 40; i++) cpu.step(s, 1);
    s[P2_BASE + P_STATE] = HITSTUN;
    for (let i = 0; i < 6; i++) expect(cpu.step(s, 1) & (IN_LP | IN_RP | IN_LK | IN_RK)).toBe(0);
    s[P2_BASE + P_STATE] = 0;
    expect(cpu.step(s, 1) & (IN_LP | IN_RP | IN_LK | IN_RK)).toBe(0);
  });

  it('knows no specials without a character (the training dummy)', () => {
    const masks = run(new Cpu(9, 'hard'), fight(560, 700), 300);
    expect(masks.every((m) => (m & (IN_LK | IN_RK)) !== (IN_LK | IN_RK))).toBe(true);
  });

  it('presses an air normal during its own jump-in', () => {
    // The sim rejects every ground move while airborne, so before this a jump-in was empty air.
    const names = simRun(new Cpu(7, 'normal', KAEL), [KAEL, KAEL], 1200);
    const air = KAEL.moves.filter((m) => m.air).map((m) => m.name);
    expect(names.some((n) => air.includes(n))).toBe(true);
    // A CPU with no character (the training dummy) has no air moves to press.
    const s = fight(560, 560 + AIR_ATTACK_RANGE - 20);
    s[P2_BASE + P_Y] = fp(60);
    expect(run(new Cpu(7, 'normal'), s, 120).every((m) => (m & (IN_LP | IN_RP | IN_LK | IN_RK)) === 0)).toBe(true);
  });

  it('anti-airs a jumping opponent with a launching move', () => {
    // rising_dragon is forward,down,downforward + RP, and it is the only KAEL motion starting with
    // a bare forward - which for a CPU on the right (facing left) is IN_LEFT.
    const want = [IN_LEFT, IN_LEFT, IN_DOWN, IN_DOWN, IN_DOWN | IN_LEFT, IN_DOWN | IN_LEFT, IN_RP];
    const dragons = (airborne: boolean) => {
      const s = fight(560, 560 + ANTI_AIR_RANGE - 20);
      if (airborne) s[P1_BASE + P_Y] = fp(70);
      const masks = run(new Cpu(2, 'normal', KAEL), s, 600);
      return masks.filter((_, i) => want.every((w, k) => masks[i + k] === w)).length;
    };
    // Against a grounded opponent the launcher is just one of three specials rolled at 30%;
    // against a jumping one it is the dedicated answer, so it comes out several times as often.
    expect(dragons(true)).toBeGreaterThan(3 * dragons(false));
  });

  it('never reaches for a throw while the opponent is airborne', () => {
    const s = fight(560, 560 + THROW_RANGE - 10);
    s[P1_BASE + P_Y] = fp(50);
    // No character, so no anti-air is available either: the guard on the throw is what has to hold.
    const masks = run(new Cpu(13, 'hard'), s, 400);
    expect(masks.every((m) => (m & (IN_LP | IN_RP)) !== (IN_LP | IN_RP))).toBe(true);
  });

  it('blocks at the height the incoming move demands', () => {
    const low = KAEL.moves.findIndex((m) => m.name === 'sweep');
    const high = KAEL.moves.findIndex((m) => m.name === 'straight');
    const blockMasks = (moveIdx: number, foeChar?: Character) => {
      const s = fight(560, 560 + ATTACK_RANGE - 10);
      s[P1_BASE + P_STATE] = ATTACK;
      s[P1_BASE + P_MOVE] = moveIdx;
      // State time is frozen inside the 24 frame window, so every decision sees a live threat.
      return run(new Cpu(4, 'normal', KAEL, foeChar), s, 120).filter((m) => m & IN_RIGHT);
    };
    expect(incomingLevel(fight(0, 0), P1_BASE, KAEL)).toBe(null);
    // A low is only ever blocked crouching, a high only ever standing.
    const lows = blockMasks(low, KAEL);
    expect(lows.length).toBeGreaterThan(0);
    expect(lows.every((m) => m & IN_DOWN)).toBe(true);
    const highs = blockMasks(high, KAEL);
    expect(highs.length).toBeGreaterThan(0);
    expect(highs.every((m) => (m & IN_DOWN) === 0)).toBe(true);
    // Without the opponent's character the CPU falls back to guessing, so it does both.
    const guessed = blockMasks(low);
    expect(guessed.some((m) => m & IN_DOWN)).toBe(true);
    expect(guessed.some((m) => (m & IN_DOWN) === 0)).toBe(true);
  });

  it('blocks a real sweep in the sim, which a guessing CPU sometimes eats', () => {
    // P1 throws exactly one sweep (down+RK, a low) at close range; the only defence is a crouch
    // block, so this proves the mask the CPU emits actually registers as a block in the sim.
    const unhurt = (seed: number, foeChar?: Character) => {
      const s = createState(1);
      s[S_PHASE] = FIGHT;
      s[P1_BASE + P_X] = fp(640);
      s[P2_BASE + P_X] = fp(700);
      const cpu = new Cpu(seed, 'normal', KAEL, foeChar);
      for (let i = 0; i < 40; i++) {
        const p1 = i < 10 ? 0 : i < 12 ? IN_DOWN | IN_RK : IN_DOWN;
        step(s, [p1, cpu.step(s, 1)], [KAEL, KAEL]);
      }
      return s[P2_BASE + P_HP]! === MAX_HP;
    };
    const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
    expect(seeds.every((n) => unhurt(n, KAEL))).toBe(true);
    expect(seeds.some((n) => !unhurt(n))).toBe(true);
  });
});
