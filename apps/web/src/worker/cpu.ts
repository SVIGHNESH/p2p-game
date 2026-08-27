import {
  FP_ONE,
  IN_DOWN,
  IN_LEFT,
  IN_LP,
  IN_LK,
  IN_RIGHT,
  IN_RK,
  IN_RP,
  IN_UP,
  P1_BASE,
  P2_BASE,
  P_HP,
  P_STATE,
  P_STATE_T,
  P_X,
  Phase,
  PState,
  S_PHASE,
  xorshift32,
} from '@gamep2p/sim';

/**
 * Distances (px) that bound the CPU's decisions. Normals reach roughly 80-110 px, so
 * ATTACK_RANGE is where a poke can connect and APPROACH_RANGE is where walking in is safe-ish.
 */
export const ATTACK_RANGE = 105;
export const THROW_RANGE = 62;
export const APPROACH_RANGE = 240;
/** Frames between decisions: the CPU cannot react faster than a human's ~10 frame reaction. */
export const REACT_FRAMES = 10;

/** Versus-CPU difficulty. `normal` is the tuning the training dummy has always used. */
export type CpuDifficulty = 'easy' | 'normal' | 'hard';
export const CPU_DIFFICULTIES: CpuDifficulty[] = ['easy', 'normal', 'hard'];

export interface CpuTuning {
  /** Frames a decision is held; the effective reaction time. */
  react: number;
  /** Percent chance an incoming attack is actually blocked (the rest of the time the CPU keeps doing what it was doing). */
  block: number;
  /** Frames between attacks. */
  cooldown: number;
  /** Percent chance a throw is taken at throw range. */
  throwChance: number;
}

export const CPU_TUNING: Record<CpuDifficulty, CpuTuning> = {
  // Slow to react, blocks less than half of what it sees, and pokes rarely.
  easy: { react: 20, block: 40, cooldown: 36, throwChance: 10 },
  normal: { react: REACT_FRAMES, block: 100, cooldown: 18, throwChance: 25 },
  // Near frame-perfect blocking and much tighter pressure.
  hard: { react: 6, block: 100, cooldown: 11, throwChance: 35 },
};
/** Frames a chosen attack button is held; long enough that press latching is irrelevant. */
export const PRESS_FRAMES = 3;

const ATTACKS = [IN_LP, IN_RP, IN_LK, IN_RK] as const;

/** Free to act: not attacking, in stun, down, getting up, throwing/thrown or KO'd. */
function canAct(s: Int32Array, base: number): boolean {
  const st = s[base + P_STATE]!;
  return st <= 3 || st === PState.Dash || st === PState.Backdash;
}

/** True while the human is in the startup/active part of an attack, i.e. worth blocking. */
function threatening(s: Int32Array, base: number): boolean {
  const st = s[base + P_STATE]!;
  return st === PState.Attack && s[base + P_STATE_T]! < 24;
}

/**
 * Deterministic CPU opponent for the training dummy (and, later, a versus-CPU mode).
 *
 * It reads only the sim snapshot and its own xorshift state, never the sim's RNG, so it cannot
 * perturb determinism; it returns an input bitmask exactly like a keyboard would, so everything
 * downstream (rollback, replay, frame advantage) treats it as an ordinary player.
 *
 * The behaviour is deliberately readable rather than strong: block what is coming, walk into
 * range, poke or throw when close, and back off after a whiff.
 */
export class Cpu {
  private rng: number;
  /** Frames left holding the current decision. */
  private hold = 0;
  private held = 0;
  /** Frames left before another attack may be started (so it does not mash). */
  private cooldown = 0;

  private readonly t: CpuTuning;

  constructor(seed = 0x9e3779b9, difficulty: CpuDifficulty = 'normal') {
    this.rng = seed | 0;
    this.t = CPU_TUNING[difficulty];
  }

  reset(): void {
    this.hold = 0;
    this.held = 0;
    this.cooldown = 0;
  }

  /** Returns 0..99. */
  private roll(): number {
    this.rng = xorshift32(this.rng);
    return (this.rng >>> 8) % 100;
  }

  /** One frame of input for the CPU-controlled player (`me`, 0 or 1). */
  step(s: Int32Array, me: 0 | 1 = 1): number {
    const base = me === 0 ? P1_BASE : P2_BASE;
    const foe = me === 0 ? P2_BASE : P1_BASE;
    if (s[S_PHASE] !== Phase.Fight || s[base + P_HP]! <= 0) {
      this.reset();
      return 0;
    }
    if (this.cooldown > 0) this.cooldown--;
    if (!canAct(s, base)) {
      // Mid-move or in stun: keep holding away so the CPU blocks the rest of a string on wake-up.
      this.hold = 0;
      return threatening(s, foe) ? this.away(s, base, foe) : 0;
    }
    if (this.hold > 0) {
      this.hold--;
      return this.held;
    }
    this.held = this.decide(s, base, foe);
    this.hold = this.t.react - 1;
    return this.held;
  }

  /** The direction bit that walks/blocks away from the opponent. */
  private away(s: Int32Array, base: number, foe: number): number {
    return s[foe + P_X]! > s[base + P_X]! ? IN_LEFT : IN_RIGHT;
  }

  private toward(s: Int32Array, base: number, foe: number): number {
    return s[foe + P_X]! > s[base + P_X]! ? IN_RIGHT : IN_LEFT;
  }

  private decide(s: Int32Array, base: number, foe: number): number {
    const dist = Math.abs(s[foe + P_X]! - s[base + P_X]!) / FP_ONE;
    const toward = this.toward(s, base, foe);
    const away = this.away(s, base, foe);

    // Defence first: an incoming attack in range is blocked, sometimes crouch-blocked.
    if (threatening(s, foe) && dist < ATTACK_RANGE + 40 && (this.t.block >= 100 || this.roll() < this.t.block)) {
      this.hold = 6;
      return this.roll() < 35 ? away | IN_DOWN : away;
    }

    if (dist <= THROW_RANGE && this.cooldown === 0 && this.roll() < this.t.throwChance) {
      this.cooldown = 40;
      this.hold = PRESS_FRAMES;
      return IN_LP | IN_RP;
    }

    if (dist <= ATTACK_RANGE) {
      if (this.cooldown > 0) return this.roll() < 50 ? away : 0;
      const r = this.roll();
      this.cooldown = this.t.cooldown;
      this.hold = PRESS_FRAMES;
      const btn = ATTACKS[r % ATTACKS.length]!;
      // Low pokes come out crouching, so the mix is not all standing highs.
      return r < 30 ? btn | IN_DOWN : btn;
    }

    if (dist <= APPROACH_RANGE) {
      const r = this.roll();
      if (r < 12) return toward | IN_UP; // jump-in
      if (r < 22) return away; // brief spacing reset
      return toward;
    }

    return this.roll() < 85 ? toward : 0;
  }
}
