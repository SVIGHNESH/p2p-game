import { IN_LK, IN_LP, IN_RK, IN_RP } from '@gamep2p/sim';

/**
 * Attack buttons only. Directions are deliberately excluded: OR-ing a stale direction into a later
 * frame can produce left+right at once and corrupts motion inputs, while an attack bit is idempotent.
 */
export const LATCH_MASK = IN_LP | IN_RP | IN_LK | IN_RK;

/**
 * Remembers attack presses that happened between two sim ticks (SPEC 5.1).
 *
 * Both the browser (rAF / 16 ms fallback) and the Worker keep only the newest input bitmask, so a
 * button tapped and released inside one 16.67 ms frame could be overwritten before the sim read it
 * and the move would simply never come out. The latch records the rising edge of every attack bit it
 * is shown and hands it to the next tick, so a press is guaranteed at least one frame of life.
 */
export class PressLatch {
  private prev = 0;
  private pending = 0;

  /** Observe a bitmask. Attack bits that went 0 -> 1 since the last mask are remembered. */
  push(mask: number): void {
    this.pending |= mask & ~this.prev & LATCH_MASK;
    this.prev = mask;
  }

  /** Consume the remembered presses (returns 0 when nothing is pending). */
  take(): number {
    const p = this.pending;
    this.pending = 0;
    return p;
  }

  /** Forget everything (new match, stop, playback). */
  reset(): void {
    this.prev = 0;
    this.pending = 0;
  }
}
