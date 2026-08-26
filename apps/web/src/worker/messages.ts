import type { SimEvent } from '@gamep2p/sim';

/** Main thread -> worker. */
export type ToWorker =
  | { type: 'start'; seed: number; chars: [unknown, unknown] }
  | { type: 'input'; p1: number; p2: number }
  | { type: 'stop' };

/** Worker -> main thread. One 'frame' per simulated tick with a copy of the state. */
export type FromWorker =
  | { type: 'frame'; state: Int32Array; events: SimEvent[] }
  | { type: 'error'; message: string };
