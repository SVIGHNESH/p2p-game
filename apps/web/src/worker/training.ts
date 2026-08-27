import { IN_DOWN, IN_LEFT, IN_RIGHT, MAX_HP, ROUND_FRAMES, P1_BASE, P2_BASE, P_FACING, P_HP, P_STATE, S_TIMER } from '@gamep2p/sim';
import type { DummyMode } from './messages.js';

/** Frames both fighters must spend in neutral before health refills. */
export const REFILL_AFTER = 60;

/** Idle, walking or crouching (PState 0..2, a const enum): safe to refill without cutting a combo short. */
function inNeutral(s: Int32Array, base: number): boolean {
  return s[base + P_STATE]! <= 2;
}

/**
 * Training rules applied by the Worker around `step()` and never inside the sim (SPEC 4):
 * pinned clock, refill after REFILL_AFTER neutral frames, synthesised dummy input.
 */
export class Training {
  dummy: DummyMode = 'stand';
  neutralFrames = 0;

  /** Runs before a frame; returns the inputs to step with. */
  before(s: Int32Array, live: readonly [number, number]): [number, number] {
    s[S_TIMER] = ROUND_FRAMES;
    if (this.neutralFrames >= REFILL_AFTER && (s[P1_BASE + P_HP]! < MAX_HP || s[P2_BASE + P_HP]! < MAX_HP)) {
      s[P1_BASE + P_HP] = MAX_HP;
      s[P2_BASE + P_HP] = MAX_HP;
    }
    if (this.dummy === 'manual') return [live[0], live[1]];
    const away = s[P2_BASE + P_FACING] === 1 ? IN_LEFT : IN_RIGHT;
    const p2 = this.dummy === 'crouch' ? IN_DOWN : this.dummy === 'block' ? away : this.dummy === 'crouch-block' ? away | IN_DOWN : 0;
    return [live[0], p2];
  }

  /** Runs after a frame. */
  after(s: Int32Array): void {
    this.neutralFrames = inNeutral(s, P1_BASE) && inNeutral(s, P2_BASE) ? this.neutralFrames + 1 : 0;
  }
}
