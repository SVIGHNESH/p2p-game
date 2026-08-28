/**
 * Arcade mode: a short single-player ladder against the CPU (SPEC screen 9).
 *
 * The ladder is a pure function of the chosen fighter, so a run can be reconstructed from
 * `{ player, bout }` alone - nothing about it needs to survive in React state or storage.
 * Each bout is an ordinary versus-CPU match (recorded, replayable); only the results screen
 * behaves differently, chaining into the next bout instead of offering a rematch.
 */
import { CHARACTER_IDS, type CharacterId } from '../match.js';
import { STAGE_COUNT } from '../render/stages.js';
import type { CpuDifficulty } from '../worker/cpu.js';

export interface ArcadeBout {
  opponent: CharacterId;
  difficulty: CpuDifficulty;
  /** Stage index for this bout; the ladder walks the stage list so no two bouts look alike. */
  stage: number;
}

/** A run in progress: the fighter the player picked and which bout of the ladder they are on. */
export interface ArcadeRun {
  player: CharacterId;
  /** 0-based index into `arcadeLadder(player)`. */
  bout: number;
}

/** Difficulty ramp, one entry per bout. Its length defines the ladder length. */
const RAMP: readonly CpuDifficulty[] = ['easy', 'normal', 'hard'];

/** Number of fights in a full run. */
export const ARCADE_BOUTS = RAMP.length;

/**
 * The ladder for a fighter: the other characters in roster order, then a mirror match as the
 * finale. Deterministic so the "next fight" preview and the fight itself always agree.
 */
export function arcadeLadder(player: CharacterId): ArcadeBout[] {
  const others = CHARACTER_IDS.filter((c) => c !== player);
  const order: CharacterId[] = [];
  for (let i = 0; i < ARCADE_BOUTS - 1; i++) order.push(others[i % others.length]!);
  order.push(player); // the rival: your own fighter, at the top difficulty
  return order.map((opponent, i) => ({ opponent, difficulty: RAMP[i]!, stage: i % STAGE_COUNT }));
}

/** The bout the run is currently on. */
export function arcadeBout(run: ArcadeRun): ArcadeBout {
  return arcadeLadder(run.player)[Math.min(Math.max(run.bout, 0), ARCADE_BOUTS - 1)]!;
}

/** The run after a win, or null when that win cleared the ladder. */
export function advanceArcade(run: ArcadeRun): ArcadeRun | null {
  return run.bout + 1 >= ARCADE_BOUTS ? null : { player: run.player, bout: run.bout + 1 };
}

/** "Fight 2 / 3" style progress label for the HUD and the results screen. */
export function arcadeLabel(run: ArcadeRun): string {
  return `Arcade - fight ${Math.min(run.bout, ARCADE_BOUTS - 1) + 1} / ${ARCADE_BOUTS}`;
}

/** Bouts cleared by finishing `run` with the given winner (0 = player). Used for the best record. */
export function arcadeCleared(run: ArcadeRun, winner: number): number {
  return winner === 0 ? Math.min(run.bout + 1, ARCADE_BOUTS) : run.bout;
}
