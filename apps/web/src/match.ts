import { S_HITSTOP, S_PHASE, S_P1_WINS, S_P2_WINS, S_ROUND, S_TIMER, S_MATCH_WINNER, P_HP, P_COMBO, MAX_HP, pbase, parseCharacter, type Character, type SimEvent } from '@gamep2p/sim';
import type { DummyMode, FromWorker, NetStats, ToWorker } from './worker/messages.js';
import type { CpuDifficulty } from './worker/cpu.js';
import type { PeerLink } from './net/peer.js';
import { decode, encode, MsgType } from '@gamep2p/protocol';
import type { Replay } from '@gamep2p/netcode';
import { InputPoller } from './input/poller.js';
import { loadBindings } from './input/bindings.js';
import kaelJson from '@gamep2p/sim/characters/kael.json';
import brakJson from '@gamep2p/sim/characters/brak.json';
import sableJson from '@gamep2p/sim/characters/sable.json';

export const CHARACTERS: Record<string, unknown> = { kael: kaelJson, brak: brakJson, sable: sableJson };
export const CHARACTER_IDS = ['kael', 'brak', 'sable'] as const;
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
  /** Training only: a hit/block was measured (see Training.advantage). */
  onAdvantage?(frames: number): void;
}

/**
 * Local-versus match: owns the sim Worker and the input poller. The main thread samples both
 * players' bitmasks once per animation frame (and on a timer when hidden) and posts them, plus
 * immediately on every key edge so a press does not wait for the next frame to reach the Worker.
 */
export class LocalMatch {
  readonly chars: [Character, Character];
  private readonly worker: Worker;
  private readonly poller: InputPoller;
  private detach: (() => void) | null = null;
  private raf = 0;
  private fallback: ReturnType<typeof setInterval> | null = null;
  private lastSent: [number, number] = [-1, -1];

  constructor(p1: CharacterId, p2: CharacterId, seed: number, private readonly h: MatchHandlers, training = false, private readonly stage = 0, cpu?: CpuDifficulty | undefined) {
    this.chars = [parseCharacter(CHARACTERS[p1]), parseCharacter(CHARACTERS[p2])];
    this.poller = new InputPoller(loadBindings());
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'frame') h.onFrame(m.state, m.events);
      else if (m.type === 'replay') this.replayWaiters.splice(0).forEach((w) => w({ ...m.replay, stage: this.stage }));
      else if (m.type === 'error') h.onError(m.message);
      else if (m.type === 'advantage') h.onAdvantage?.(m.frames);
    };
    this.post({ type: 'start', seed, chars: [CHARACTERS[p1], CHARACTERS[p2]], characters: [CHARACTER_IDS.indexOf(p1), CHARACTER_IDS.indexOf(p2)], training, cpu });
  }

  /** Training: change the P2 dummy's behaviour. */
  setDummy(dummy: DummyMode): void {
    this.post({ type: 'training', dummy });
  }

  /** Freeze or resume the sim clock (pause menu). Cosmetics keep rendering; no sim time accrues. */
  setPaused(paused: boolean): void {
    this.post({ type: 'pause', paused });
  }

  start(): void {
    this.detach = this.poller.attach(window, () => this.sendInputs());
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

  private readonly replayWaiters: Array<(r: Replay) => void> = [];

  /** Input stream recorded so far; must be awaited before stop(). */
  replay(): Promise<Replay> {
    return new Promise((resolve) => { this.replayWaiters.push(resolve); this.post({ type: 'replay' }); });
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

export interface OnlineMatchHandlers extends MatchHandlers {
  onStats(stats: NetStats): void;
  onPeerLeft(): void;
  /** The peer conceded (FORFEIT over the lobby channel); the connection is still up. */
  onForfeit(): void;
}

/**
 * Test hook: `#...&bridge=1` in the URL at load time forces the main-thread bridge (SPEC 5.1.1), so the
 * Safari fallback path can be exercised on browsers that would otherwise transfer the channel.
 */
const FORCE_BRIDGE = typeof location !== 'undefined' && /(^#|&)bridge=1(&|$)/.test(location.hash);

/** Transfer the DataChannel into the worker where supported; returns false to fall back to bridging. */
function transferChannel(worker: Worker, dc: RTCDataChannel): boolean {
  if (FORCE_BRIDGE) return false;
  try {
    worker.postMessage({ type: 'channel', dc } satisfies ToWorker, [dc as unknown as Transferable]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Online match: the Worker runs the netcode Session; this controller pumps local input,
 * forwards DataChannel bytes both ways, and relays net stats to the HUD.
 */
export class OnlineMatch {
  readonly chars: [Character, Character];
  private readonly worker: Worker;
  private readonly poller: InputPoller;
  private detach: (() => void) | null = null;
  private raf = 0;
  private fallback: ReturnType<typeof setInterval> | null = null;
  private last = -1;

  constructor(
    p1: CharacterId, p2: CharacterId, seed: number, inputDelay: number,
    readonly local: 0 | 1, private readonly link: PeerLink, private readonly h: OnlineMatchHandlers, private readonly stage = 0,
  ) {
    this.chars = [parseCharacter(CHARACTERS[p1]), parseCharacter(CHARACTERS[p2])];
    this.poller = new InputPoller(loadBindings());
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'frame') h.onFrame(m.state, m.events);
      else if (m.type === 'send') { const dc = this.gameChannel; if (dc?.readyState === 'open') dc.send(m.bytes as Uint8Array<ArrayBuffer>); }
      else if (m.type === 'stats') h.onStats(m.stats);
      else if (m.type === 'closed') h.onPeerLeft();
      else if (m.type === 'replay') this.replayWaiters.splice(0).forEach((w) => w({ ...m.replay, stage: this.stage }));
      else if (m.type === 'error') h.onError(m.message);
    };
    this.worker.postMessage({
      type: 'start-online', seed, chars: [CHARACTERS[p1], CHARACTERS[p2]], local, inputDelay,
      characters: [CHARACTER_IDS.indexOf(p1), CHARACTER_IDS.indexOf(p2)],
    } satisfies ToWorker);
    // Preferred: the worker owns a fresh game channel, so game traffic never waits on the main thread.
    // Fallback (Safari refuses the transfer; Chromium 138+ and Firefox 153 accept it): the main thread bridges the game channel's
    // bytes through postMessage in both directions.
    let bridged = true;
    const game = link.openGameChannel();
    if (game) {
      if (transferChannel(this.worker, game)) bridged = false;
      else this.bridge(game);
    }
    this.bridged = bridged;
    // Lobby traffic during a match: only FORFEIT matters (the peer conceded while still connected);
    // the peer leaving outright still surfaces through the lobby channel closing.
    link.rebind({
      onPeerLeft: () => h.onPeerLeft(),
      onData: (bytes) => {
        let m; try { m = decode(bytes); } catch { return; }
        if (m.type === MsgType.FORFEIT) h.onForfeit();
      },
    });
  }


  private readonly replayWaiters: Array<(r: Replay) => void> = [];
  private gameChannel: RTCDataChannel | null = null;

  private bridge(dc: RTCDataChannel): void {
    this.gameChannel = dc;
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (ev) => this.receive(new Uint8Array(ev.data as ArrayBuffer));
    dc.onclose = () => this.h.onPeerLeft();
  }

  /** Confirmed input stream recorded so far; must be awaited before stop(). */
  replay(): Promise<Replay> {
    return new Promise((resolve) => { this.replayWaiters.push(resolve); this.worker.postMessage({ type: 'replay' } satisfies ToWorker); });
  }

  /** Concede the match: one FORFEIT over the reliable lobby channel; the connection stays up for a rematch. */
  forfeit(): void {
    this.link.send(encode({ type: MsgType.FORFEIT }));
  }

  /** True when DataChannel bytes go through the main thread instead of the worker. */
  readonly bridged: boolean;

  /** Feed raw DataChannel bytes from the peer. */
  receive(bytes: Uint8Array): void {
    this.worker.postMessage({ type: 'net', bytes } satisfies ToWorker, [bytes.buffer as ArrayBuffer]);
  }

  start(): void {
    this.detach = this.poller.attach(window, () => this.sendInput());
    const pump = () => { this.sendInput(); this.raf = requestAnimationFrame(pump); };
    this.raf = requestAnimationFrame(pump);
    this.fallback = setInterval(() => this.sendInput(), 16);
  }

  private sendInput(): void {
    // Online: the local player always uses the P1 bindings / pad 0.
    const v = this.poller.sample()[0];
    if (v === this.last) return;
    this.last = v;
    const msg: ToWorker = this.local === 0 ? { type: 'input', p1: v, p2: 0 } : { type: 'input', p1: 0, p2: v };
    this.worker.postMessage(msg);
  }

  stop(): void {
    this.detach?.();
    cancelAnimationFrame(this.raf);
    if (this.fallback) clearInterval(this.fallback);
    this.worker.postMessage({ type: 'stop' } satisfies ToWorker);
    this.worker.terminate();
    if (this.gameChannel) { this.gameChannel.onclose = null; this.gameChannel.close(); this.gameChannel = null; }
  }
}

export interface ReplayMatchHandlers extends MatchHandlers {
  /** The recorded stream ran out; the sim is left on its last frame. */
  onReplayEnd(): void;
}

/** Playback of a replay file: the Worker steps the recorded inputs at 60 Hz; no input is sampled. */
export class ReplayMatch {
  readonly chars: [Character, Character];
  readonly frames: number;
  private readonly worker: Worker;

  constructor(replay: Replay, h: ReplayMatchHandlers) {
    const ids = replay.characters.map((i) => CHARACTER_IDS[i]) as [CharacterId | undefined, CharacterId | undefined];
    if (!ids[0] || !ids[1]) throw new Error('replay uses an unknown character');
    this.chars = [parseCharacter(CHARACTERS[ids[0]]), parseCharacter(CHARACTERS[ids[1]])];
    this.frames = replay.inputs.length >> 1;
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'frame') h.onFrame(m.state, m.events);
      else if (m.type === 'replay-end') h.onReplayEnd();
      else if (m.type === 'error') h.onError(m.message);
    };
    this.worker.postMessage({ type: 'start-replay', seed: replay.seed, chars: [CHARACTERS[ids[0]], CHARACTERS[ids[1]]], inputs: replay.inputs } satisfies ToWorker);
  }

  start(): void {}

  /** Pause/resume, step one frame (while paused), set speed (0.25..4) or seek to an absolute frame. */
  control(c: { paused?: boolean; step?: boolean; speed?: number; seek?: number }): void {
    this.worker.postMessage({ type: 'playback', ...c } satisfies ToWorker);
  }

  replay(): Promise<Replay> {
    return Promise.reject(new Error('playback does not record'));
  }

  stop(): void {
    this.worker.postMessage({ type: 'stop' } satisfies ToWorker);
    this.worker.terminate();
  }
}
