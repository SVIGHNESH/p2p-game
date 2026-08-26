import { createState, step, type Chars, type EventSink } from '@gamep2p/sim';

/** Replay file: full confirmed input stream of a match. `inputs` is 2 x u16 per frame, frame 1 first. */
export interface Replay {
  version: 1;
  seed: number;
  characters: [number, number];
  stage: number;
  inputDelay: number;
  /** Interleaved [p1, p2, p1, p2, ...] for frames 1..n. */
  inputs: number[];
}

/** Re-run a replay offline. Returns the final state; `onFrame` is called after each step. */
export function runReplay(r: Replay, chars: Chars, onFrame?: (s: Int32Array) => void, emit?: EventSink): Int32Array {
  const s = createState(r.seed);
  const n = r.inputs.length >> 1;
  for (let i = 0; i < n; i++) {
    step(s, [r.inputs[i * 2]!, r.inputs[i * 2 + 1]!], chars, emit);
    onFrame?.(s);
  }
  return s;
}
