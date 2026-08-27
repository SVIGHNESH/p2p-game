import type { SimEvent } from '@gamep2p/sim';
import type { CpuDifficulty } from './cpu.js';
import type { Replay, StallReason } from '@gamep2p/netcode';

/** Training dummy behaviour; `manual` hands P2 back to its keyboard/pad bindings. */
export type DummyMode = 'stand' | 'crouch' | 'block' | 'crouch-block' | 'cpu' | 'manual';
export const DUMMY_MODES: DummyMode[] = ['stand', 'crouch', 'block', 'crouch-block', 'cpu', 'manual'];

/** Main thread -> worker. */
export type ToWorker =
  | { type: 'start'; seed: number; chars: [unknown, unknown]; characters: [number, number]; /** Training: clock frozen, health refills in neutral, dummy behaviour applies. */ training?: boolean; /** Offline versus-CPU: the worker drives P2 with the CPU at this difficulty. Ignored in training (use the `cpu` dummy) and online. */ cpu?: CpuDifficulty | undefined }
  /** Training only: change how the P2 dummy behaves. */
  | { type: 'training'; dummy: DummyMode }
  /** Online: run a netcode Session for `local`; `net` messages are DataChannel bytes from the peer. */
  | { type: 'start-online'; seed: number; chars: [unknown, unknown]; local: 0 | 1; inputDelay: number; characters: [number, number] }
  /** Playback: step a recorded input stream at 60 Hz; no live input is accepted. */
  | { type: 'start-replay'; seed: number; chars: [unknown, unknown]; inputs: number[] }
  /** Playback controls: pause/resume, advance exactly one frame while paused, change speed (0.25..4), or seek to an absolute frame. */
  | { type: 'playback'; paused?: boolean; step?: boolean; speed?: number; seek?: number }
  /** Offline only (local/training): freeze or resume the sim clock. Ignored while a netcode Session is running. */
  | { type: 'pause'; paused: boolean }
  | { type: 'input'; p1: number; p2: number }
  | { type: 'net'; bytes: Uint8Array }
  /** Online: a transferred RTCDataChannel; the worker then sends/receives directly, bypassing the main thread. */
  | { type: 'channel'; dc: RTCDataChannel }
  /** Ask for the input stream recorded so far; answered with a 'replay' message. */
  | { type: 'replay' }
  /** Boot: answered with 'ready' once the module (sim + netcode) has loaded, so the Loading screen can warm the worker. */
  | { type: 'ping' }
  | { type: 'stop' };

export interface NetStats {
  rtt: number;
  /** Frames re-simulated in the last second. */
  rollbacks: number;
  stall: StallReason;
  status: 'ok' | 'lost' | 'forfeit';
  desynced: boolean;
}

/** Worker -> main thread. One 'frame' per simulated tick with a copy of the state. */
export type FromWorker =
  | { type: 'frame'; state: Int32Array; events: SimEvent[] }
  /** Online: bytes to send over the DataChannel. */
  | { type: 'send'; bytes: Uint8Array }
  | { type: 'stats'; stats: NetStats }
  /** Training: frame advantage of the last hit/block from P1's point of view (positive = P1 recovers first). */
  | { type: 'advantage'; frames: number }
  /** Online (transferred channel only): the DataChannel closed. */
  | { type: 'closed' }
  | { type: 'replay'; replay: Replay }
  /** Playback: the recorded stream is exhausted (sent after the last frame). */
  | { type: 'replay-end' }
  /** Boot: reply to 'ping'. */
  | { type: 'ready' }
  | { type: 'error'; message: string };
