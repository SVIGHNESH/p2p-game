/// <reference lib="webworker" />
import { createState, parseCharacter, step, type Chars, type SimEvent } from '@gamep2p/sim';
import type { FromWorker, ToWorker } from './messages.js';

const MS_PER_FRAME = 1000 / 60;
let state: Int32Array | null = null;
let chars: Chars | null = null;
let inputs: [number, number] = [0, 0];
let timer: ReturnType<typeof setInterval> | null = null;
let nextTick = 0;

function post(m: FromWorker, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(m, transfer);
}

function loop(): void {
  if (!state || !chars) return;
  const now = performance.now();
  // Catch up at most 4 frames when the tab was throttled; beyond that just resync the clock.
  let n = 0;
  while (now >= nextTick && n < 4) {
    const events: SimEvent[] = [];
    step(state, inputs, chars, (e) => events.push(e));
    const copy = state.slice();
    post({ type: 'frame', state: copy, events }, [copy.buffer]);
    nextTick += MS_PER_FRAME;
    n++;
  }
  if (now - nextTick > MS_PER_FRAME * 4) nextTick = now;
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    if (m.type === 'start') {
      chars = [parseCharacter(m.chars[0]), parseCharacter(m.chars[1])];
      state = createState(m.seed);
      inputs = [0, 0];
      nextTick = performance.now();
      if (timer) clearInterval(timer);
      // 4 ms interval: the loop itself decides when a frame is due, so timer drift never changes sim speed.
      timer = setInterval(loop, 4);
    } else if (m.type === 'input') {
      inputs = [m.p1, m.p2];
    } else if (m.type === 'stop') {
      if (timer) clearInterval(timer);
      timer = null;
      state = null;
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
