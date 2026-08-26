import { S_HITSTOP, S_PHASE, S_P1_WINS, S_P2_WINS, S_ROUND, S_TIMER, S_MATCH_WINNER, P_HP, P_COMBO, MAX_HP, pbase, parseCharacter, type Character, type SimEvent } from '@gamep2p/sim';
import type { FromWorker, ToWorker } from './worker/messages.js';
import { InputPoller } from './input/poller.js';
import { loadBindings } from './input/bindings.js';
import kaelJson from '@gamep2p/sim/characters/kael.json';
import brakJson from '@gamep2p/sim/characters/brak.json';

export const CHARACTERS: Record<string, unknown> = { kael: kaelJson, brak: brakJson };
export const CHARACTER_IDS = ['kael', 'brak'] as const;
export type CharacterId = (typeof CHARACTER_IDS)[number];

/** Plain snapshot for the React HUD; rebuilt each sim frame. */
export interface HudState {
  frame: number;
  hp: [number, number];
  wins: [number, number];
  round: number;
  timer: number;
  phase: number;
  combo: [number, number];
  matchWinner: number;
  hitstop: number;
}

export function hudFrom(s: Int32Array): HudState {
  return {
    frame: s[0]!,
    hp: [Math.max(0, s[pbase(0) + P_HP]!) / MAX_HP, Math.max(0, s[pbase(1) + P_HP]!) / MAX_HP],
    wins: [s[S_P1_WINS]!, s[S_P2_WINS]!],
    round: s[S_ROUND]!,
    timer: Math.ceil(s[S_TIMER]! / 60),
    phase: s[S_PHASE]!,
    // combo counter shows hits landed ON the other player
    combo: [s[pbase(1) + P_COMBO]!, s[pbase(0) + P_COMBO]!],
    matchWinner: s[S_MATCH_WINNER]!,
    hitstop: s[S_HITSTOP]!,
  };
}

export interface MatchHandlers {
  onFrame(state: Int32Array, events: SimEvent[]): void;
  onError(message: string): void;
}

/**
 * Local-versus match: owns the sim Worker and the input poller. The main thread samples both
 * players' bitmasks once per animation frame (and on a timer when hidden) and posts them.
 */
export class LocalMatch {
  readonly chars: [Character, Character];
  private readonly worker: Worker;
  private readonly poller: InputPoller;
  private detach: (() => void) | null = null;
  private raf = 0;
  private fallback: ReturnType<typeof setInterval> | null = null;
  private lastSent: [number, number] = [-1, -1];

  constructor(p1: CharacterId, p2: CharacterId, seed: number, private readonly h: MatchHandlers) {
    this.chars = [parseCharacter(CHARACTERS[p1]), parseCharacter(CHARACTERS[p2])];
    this.poller = new InputPoller(loadBindings());
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'frame') h.onFrame(m.state, m.events);
      else h.onError(m.message);
    };
    this.post({ type: 'start', seed, chars: [CHARACTERS[p1], CHARACTERS[p2]] });
  }

  start(): void {
    this.detach = this.poller.attach();
    const pump = () => {
      this.sendInputs();
      this.raf = requestAnimationFrame(pump);
    };
    this.raf = requestAnimationFrame(pump);
    // rAF stops in background tabs; keep sampling so held keys are still honoured.
    this.fallback = setInterval(() => this.sendInputs(), 16);
  }

  private sendInputs(): void {
    const [p1, p2] = this.poller.sample();
    if (p1 === this.lastSent[0] && p2 === this.lastSent[1]) return;
    this.lastSent = [p1, p2];
    this.post({ type: 'input', p1, p2 });
  }

  /** Last sampled bitmasks (for the training input display). */
  sampleForDisplay(): [number, number] {
    return this.lastSent[0] < 0 ? [0, 0] : this.lastSent;
  }

  private post(m: ToWorker): void {
    this.worker.postMessage(m);
  }

  stop(): void {
    this.detach?.();
    cancelAnimationFrame(this.raf);
    if (this.fallback) clearInterval(this.fallback);
    this.post({ type: 'stop' });
    this.worker.terminate();
  }
}
