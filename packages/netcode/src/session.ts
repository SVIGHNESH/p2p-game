import { MAX_INPUTS_PER_MSG, MsgType, type HashMsg, type InputMsg, type Message, type PingMsg, type PongMsg } from '@gamep2p/protocol';
import { createState, fnv1a, step, STATE_SIZE, type Chars, type EventSink, type SimEvent } from '@gamep2p/sim';
import type { Replay } from './replay.js';

export interface SessionConfig {
  localPlayer: 0 | 1;
  seed: number;
  chars: Chars;
  /** Character indices and stage, recorded into the replay only. */
  characters?: [number, number];
  stage?: number;
  /** Frames of local input delay (0..5). Default 2. */
  inputDelay?: number;
  /** Max frames simulated ahead of confirmed remote input before stalling. Default 8. */
  maxRollback?: number;
  /** Send a state hash every N frames. Default 30. */
  hashInterval?: number;
  /** Send a PING every N frames. Default 30. */
  pingInterval?: number;
  onEvent?: EventSink | undefined;
  /** Called once when a hash mismatch is detected. */
  onDesync?: ((info: DesyncInfo) => void) | undefined;
}

export interface DesyncInfo { frame: number; localHash: number; remoteHash: number }

export type StallReason = 'none' | 'waiting' | 'sync';

export interface TickResult {
  /** True if the sim advanced by one frame. */
  stepped: boolean;
  stall: StallReason;
  /** Frames re-simulated by rollback during this tick (0 if none). */
  rolledBack: number;
  /** Messages to send to the peer, in order. */
  out: Message[];
}

export type ConnectionStatus = 'ok' | 'lost' | 'forfeit';

const INPUT_RING = 256;
const SNAP_RING = 16;
const LOST_MS = 3000;
const FORFEIT_MS = 10_000;
const MS_PER_FRAME = 1000 / 60;

/**
 * Rollback session for one peer. Transport-agnostic: feed decoded remote messages via
 * `receive()`, call `tick()` once per 60 Hz frame, and send whatever `out` it returns.
 *
 * Frame model: `frame()` is the last simulated frame (0 = initial state). Frame n's inputs
 * are the ones consumed by the step that produces frame n. A local input pressed on the tick
 * that advances to frame n is scheduled for frame n + inputDelay.
 */
export class Session {
  readonly state: Int32Array;
  readonly local: 0 | 1;
  readonly inputDelay: number;
  readonly maxRollback: number;
  private readonly chars: Chars;
  private readonly hashInterval: number;
  private readonly pingInterval: number;
  private readonly onEvent: EventSink;
  private readonly onDesync: ((i: DesyncInfo) => void) | undefined;

  private readonly snaps: Int32Array[] = [];
  private readonly inputs: [Uint16Array, Uint16Array] = [new Uint16Array(INPUT_RING), new Uint16Array(INPUT_RING)];
  /** Highest frame with a real (not predicted) remote input; all lower frames are also real. */
  private remoteConfirmed: number;
  /** Highest frame with a scheduled local input. */
  private localScheduled: number;
  /** Lowest mispredicted frame awaiting rollback, or -1. */
  private rollbackFrom = -1;
  /** Highest frame whose events were already emitted. */
  private emittedFrame = 0;

  private lastHashedFrame = 0;
  private readonly localHashes = new Map<number, number>();
  private readonly remoteHashes = new Map<number, number>();
  private desynced = false;

  private lastRecvMs = -1;
  private rttMs = 0;
  /** Estimated frames the local sim is ahead of the remote sim (EMA). */
  private advantage = 0;
  private lastSkipFrame = -1000;
  private lastPingFrame = -1000;
  private lastRemoteNow = -1;
  /** Newest input frame the peer has ever sent (implicit ack of its progress). */
  private remoteNewest = -1;

  private readonly replayInputs: number[] = [];
  private readonly replayMeta: { characters: [number, number]; stage: number };
  private readonly seed: number;

  constructor(cfg: SessionConfig) {
    this.local = cfg.localPlayer;
    this.seed = cfg.seed;
    this.chars = cfg.chars;
    this.inputDelay = clampInt(cfg.inputDelay ?? 2, 0, 5);
    this.maxRollback = clampInt(cfg.maxRollback ?? 8, 1, SNAP_RING - 2);
    this.hashInterval = cfg.hashInterval ?? 30;
    this.pingInterval = cfg.pingInterval ?? 30;
    this.onEvent = cfg.onEvent ?? (() => {});
    this.onDesync = cfg.onDesync;
    this.replayMeta = { characters: cfg.characters ?? [0, 1], stage: cfg.stage ?? 0 };
    this.state = createState(cfg.seed);
    for (let i = 0; i < SNAP_RING; i++) this.snaps.push(new Int32Array(STATE_SIZE));
    this.snaps[0]!.set(this.state);
    // Frames 1..inputDelay are neutral for both sides so both peers agree without any exchange.
    this.localScheduled = this.inputDelay;
    this.remoteConfirmed = this.inputDelay;
  }

  get remote(): 0 | 1 { return this.local === 0 ? 1 : 0; }
  frame(): number { return this.state[0]!; }
  confirmedFrame(): number { return Math.min(this.remoteConfirmed, this.localScheduled, this.frame()); }
  rtt(): number { return this.rttMs; }
  frameAdvantage(): number { return this.advantage; }
  isDesynced(): boolean { return this.desynced; }

  /** Feed a decoded message from the peer. `nowMs` is a monotonic clock. */
  receive(msg: Message, nowMs: number): Message[] {
    this.lastRecvMs = nowMs;
    switch (msg.type) {
      case MsgType.INPUT: this.receiveInputs(msg); return [];
      case MsgType.PING: return [{ type: MsgType.PONG, timestamp: msg.timestamp }];
      // (PONG echoes the sender's own u32 timestamp; RTT = ts(now) - timestamp, mod 2^32.)
      case MsgType.PONG: this.rttMs = Math.max(0, (ts(nowMs) - msg.timestamp) >>> 0); return [];
      case MsgType.HASH: this.receiveHash(msg); return [];
      default: return [];
    }
  }

  private receiveInputs(msg: InputMsg): void {
    const r = this.inputs[this.remote]!;
    const newest = msg.frame + msg.inputs.length - 1;
    if (newest > this.remoteNewest) this.remoteNewest = newest;
    for (let i = 0; i < msg.inputs.length; i++) {
      const f = msg.frame + i;
      if (f <= this.remoteConfirmed) continue;
      if (f !== this.remoteConfirmed + 1) break; // gap: wait for the redundant resend
      const v = msg.inputs[i]!;
      const idx = f % INPUT_RING;
      if (f <= this.frame() && r[idx] !== v) {
        if (this.rollbackFrom < 0 || f < this.rollbackFrom) this.rollbackFrom = f;
      }
      r[idx] = v;
      this.remoteConfirmed = f;
    }
    // Remote's sim frame when it sent this = newest - its input delay (assumed equal to ours).
    // Ahead-estimate: its frame now ~= that + one-way latency in frames.
    const remoteNow = newest - this.inputDelay + this.rttMs / 2 / MS_PER_FRAME;
    if (remoteNow > this.lastRemoteNow) {
      this.lastRemoteNow = remoteNow;
      const adv = this.frame() - remoteNow;
      this.advantage = this.advantage * 0.9 + adv * 0.1;
    }
  }

  private receiveHash(msg: HashMsg): void {
    this.remoteHashes.set(msg.frame, msg.hash);
    this.compareHashes();
  }

  private compareHashes(): void {
    if (this.desynced) return;
    for (const [f, lh] of this.localHashes) {
      const rh = this.remoteHashes.get(f);
      if (rh === undefined) continue;
      this.localHashes.delete(f);
      this.remoteHashes.delete(f);
      if (rh !== lh) {
        this.desynced = true;
        this.onDesync?.({ frame: f, localHash: lh, remoteHash: rh });
        return;
      }
    }
    // Drop stale remote hashes we will never match (older than anything we can still hash).
    for (const f of this.remoteHashes.keys()) if (f <= this.lastHashedFrame) this.remoteHashes.delete(f);
  }

  /**
   * Run one 60 Hz tick with the local input bitmask. Performs pending rollback first, then
   * either steps one frame or stalls. Always returns an INPUT message for redundancy.
   */
  tick(localInput: number, nowMs: number): TickResult {
    const out: Message[] = [];
    const rolledBack = this.applyRollback();
    let stall: StallReason = 'none';
    let stepped = false;

    const next = this.frame() + 1;
    if (this.remoteConfirmed < next - this.maxRollback) {
      stall = 'waiting';
    } else if (this.advantage > 1 && next - this.lastSkipFrame > 10) {
      // We are ahead of the peer: skip one tick so it can catch up. Bleed the estimate so a
      // single skip is not repeated on stale data.
      stall = 'sync';
      this.lastSkipFrame = next;
      this.advantage -= 1;
    } else {
      this.scheduleLocal(localInput & 0xffff);
      this.simulate(next);
      stepped = true;
    }

    out.push(this.inputMsg());
    this.recordReplay();
    this.emitHashes(out);
    if (stepped && next - this.lastPingFrame >= this.pingInterval) {
      this.lastPingFrame = next;
      out.push({ type: MsgType.PING, timestamp: ts(nowMs) } satisfies PingMsg);
    }
    return { stepped, stall, rolledBack, out };
  }

  /** Apply any pending rollback without advancing. Returns frames re-simulated. */
  resync(): number {
    const n = this.applyRollback();
    this.recordReplay();
    return n;
  }

  /** Redundant INPUT message for the current window; send this on a stall timer if not ticking. */
  resendInputs(): InputMsg {
    return this.inputMsg();
  }

  connectionStatus(nowMs: number): ConnectionStatus {
    if (this.lastRecvMs < 0) return 'ok';
    const silent = nowMs - this.lastRecvMs;
    if (silent >= FORFEIT_MS) return 'forfeit';
    if (silent >= LOST_MS) return 'lost';
    return 'ok';
  }

  /** Replay of all confirmed frames so far. */
  replay(): Replay {
    return {
      version: 1,
      seed: this.seed,
      characters: this.replayMeta.characters,
      stage: this.replayMeta.stage,
      inputDelay: this.inputDelay,
      inputs: this.replayInputs.slice(),
    };
  }

  // ---- internals ----

  private scheduleLocal(v: number): void {
    const f = this.frame() + 1 + this.inputDelay;
    if (f <= this.localScheduled) return; // already scheduled (e.g. after a stall)
    this.inputs[this.local]![f % INPUT_RING] = v;
    this.localScheduled = f;
  }

  private inputAt(p: 0 | 1, f: number): number {
    const ring = this.inputs[p]!;
    if (p === this.local) {
      // Local inputs are always scheduled ahead thanks to input delay, except with delay 0 on a
      // stalled tick; fall back to the last known one.
      return ring[Math.min(f, this.localScheduled) % INPUT_RING]!;
    }
    if (f <= this.remoteConfirmed) return ring[f % INPUT_RING]!;
    // Prediction: repeat the last confirmed input; store it so mismatches are detectable.
    const v = ring[this.remoteConfirmed % INPUT_RING]!;
    ring[f % INPUT_RING] = v;
    return v;
  }

  private simulate(f: number): void {
    const a = this.inputAt(0, f);
    const b = this.inputAt(1, f);
    const emit = f > this.emittedFrame ? this.onEvent : undefined;
    step(this.state, [a, b], this.chars, emit);
    this.snaps[f % SNAP_RING]!.set(this.state);
    if (f > this.emittedFrame) this.emittedFrame = f;
  }

  private applyRollback(): number {
    if (this.rollbackFrom < 0) return 0;
    const from = this.rollbackFrom;
    const to = this.frame();
    this.rollbackFrom = -1;
    if (from > to) return 0;
    if (to - (from - 1) >= SNAP_RING) throw new Error(`rollback of ${to - from + 1} frames exceeds snapshot ring`);
    this.state.set(this.snaps[(from - 1) % SNAP_RING]!);
    for (let f = from; f <= to; f++) this.simulate(f);
    return to - from + 1;
  }

  private inputMsg(): InputMsg {
    // The window must reach back to whatever the peer might still be missing. The newest frame
    // it has sent us tells us its sim frame at that time (newest - delay), and it has confirmed
    // all of ours up to at least that - maxRollback (else it could not have advanced that far).
    // Our own frame - maxRollback bounds it too. Clamp to the protocol maximum.
    const ring = this.inputs[this.local]!;
    const newest = this.localScheduled;
    const peerFrame = this.remoteNewest < 0 ? this.frame() : this.remoteNewest - this.inputDelay;
    const lo = Math.min(this.frame(), peerFrame) - this.maxRollback;
    const first = Math.max(1, lo, newest - MAX_INPUTS_PER_MSG + 1);
    const inputs: number[] = [];
    for (let f = first; f <= newest; f++) inputs.push(ring[f % INPUT_RING]!);
    return { type: MsgType.INPUT, frame: first, inputs };
  }

  private recordReplay(): void {
    const upTo = this.confirmedFrame();
    let f = (this.replayInputs.length >> 1) + 1;
    for (; f <= upTo; f++) {
      this.replayInputs.push(this.inputs[0]![f % INPUT_RING]!, this.inputs[1]![f % INPUT_RING]!);
    }
  }

  private emitHashes(out: Message[]): void {
    const upTo = this.confirmedFrame();
    const oldest = this.frame() - SNAP_RING + 1;
    let f = this.lastHashedFrame + this.hashInterval;
    for (; f <= upTo; f += this.hashInterval) {
      this.lastHashedFrame = f;
      if (f < oldest || f < 1) continue; // snapshot already overwritten; skip this checkpoint
      const h = fnv1a(this.snaps[f % SNAP_RING]!);
      this.localHashes.set(f, h);
      out.push({ type: MsgType.HASH, frame: f, hash: h });
    }
    this.compareHashes();
  }
}

/** Millisecond clock folded into u32 for the wire (performance.now() is fractional). */
function ts(ms: number): number {
  return Math.floor(ms) >>> 0;
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v | 0));
}

export type { SimEvent, PongMsg };
