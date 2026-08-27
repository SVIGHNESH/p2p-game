import { IN_DOWN, IN_LEFT, IN_RIGHT, MAX_HP, ROUND_FRAMES, P1_BASE, P2_BASE, P_FACING, P_HP, P_STATE, S_FRAME, S_TIMER, type SimEvent } from '@gamep2p/sim';
import type { DummyMode } from './messages.js';
import { Cpu } from './cpu.js';

/** Frames both fighters must spend in neutral before health refills. */
export const REFILL_AFTER = 60;

/** Idle, walking or crouching (PState 0..2, a const enum): safe to refill without cutting a combo short. */
function inNeutral(s: Int32Array, base: number): boolean {
  return s[base + P_STATE]! <= 2;
}

/** Free to act: not attacking, in stun, down, getting up, throwing/thrown or KO'd (PState 4..8, 11..13). */
function canAct(s: Int32Array, base: number): boolean {
  const st = s[base + P_STATE]!;
  return st <= 3 || st === 9 || st === 10;
}

/** A hit/block being measured: the frame each side became free again, -1 while still busy. */
interface Pending { attacker: number; attackerFree: number; defenderFree: number }

/**
 * Training rules applied by the Worker around `step()` and never inside the sim (SPEC 4):
 * pinned clock, refill after REFILL_AFTER neutral frames, synthesised dummy input.
 */
export class Training {
  dummy: DummyMode = 'stand';
  neutralFrames = 0;
  /**
   * Frame advantage of the last hit or block from P1's point of view (positive = P1 recovers first),
   * null until the first one has been measured; `advantageSeq` increments per measurement.
   */
  advantage: number | null = null;
  advantageSeq = 0;
  private pending: Pending | null = null;
  /** Drives the `cpu` dummy mode; deterministic and fed only the snapshot. */
  private cpu = new Cpu();

  /** Runs before a frame; returns the inputs to step with. */
  before(s: Int32Array, live: readonly [number, number]): [number, number] {
    s[S_TIMER] = ROUND_FRAMES;
    if (this.neutralFrames >= REFILL_AFTER && (s[P1_BASE + P_HP]! < MAX_HP || s[P2_BASE + P_HP]! < MAX_HP)) {
      s[P1_BASE + P_HP] = MAX_HP;
      s[P2_BASE + P_HP] = MAX_HP;
    }
    if (this.dummy === 'manual') return [live[0], live[1]];
    if (this.dummy === 'cpu') return [live[0], this.cpu.step(s, 1)];
    const away = s[P2_BASE + P_FACING] === 1 ? IN_LEFT : IN_RIGHT;
    const p2 = this.dummy === 'crouch' ? IN_DOWN : this.dummy === 'block' ? away : this.dummy === 'crouch-block' ? away | IN_DOWN : 0;
    return [live[0], p2];
  }

  /** Runs after a frame with the events that frame emitted. */
  after(s: Int32Array, events: readonly SimEvent[] = []): void {
    this.neutralFrames = inNeutral(s, P1_BASE) && inNeutral(s, P2_BASE) ? this.neutralFrames + 1 : 0;
    // A new hit/block (or the next hit of a combo) restarts the measurement; throws are not measured.
    for (const e of events) {
      if ((e.type === 'hit' || e.type === 'block') && (e.player === 0 || e.player === 1)) this.pending = { attacker: e.player, attackerFree: -1, defenderFree: -1 };
    }
    const p = this.pending;
    if (!p) return;
    const frame = s[S_FRAME]!;
    const aBase = p.attacker === 0 ? P1_BASE : P2_BASE;
    const dBase = p.attacker === 0 ? P2_BASE : P1_BASE;
    if (p.attackerFree < 0 && canAct(s, aBase)) p.attackerFree = frame;
    if (p.defenderFree < 0 && canAct(s, dBase)) p.defenderFree = frame;
    if (p.attackerFree >= 0 && p.defenderFree >= 0) {
      const adv = p.defenderFree - p.attackerFree;
      this.advantage = p.attacker === 0 ? adv : -adv;
      this.advantageSeq++;
      this.pending = null;
    }
  }
}
