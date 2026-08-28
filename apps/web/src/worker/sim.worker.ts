/// <reference lib="webworker" />
import { createState, parseCharacter, step, type Chars, type SimEvent } from '@gamep2p/sim';
import { Session, type Replay } from '@gamep2p/netcode';
import { Encoder, decode, MsgType, type Message } from '@gamep2p/protocol';
import type { FromWorker, NetStats, ToWorker } from './messages.js';
import { Training } from './training.js';
import { PressLatch } from '../input/latch.js';
import { Cpu } from './cpu.js';

let training: Training | null = null;
/** Versus-CPU: drives P2 offline when the match was started with a difficulty. */
let cpu: Cpu | null = null;

const MS_PER_FRAME = 1000 / 60;
let state: Int32Array | null = null;
let chars: Chars | null = null;
let inputs: [number, number] = [0, 0];
const latch: [PressLatch, PressLatch] = [new PressLatch(), new PressLatch()];
let timer: ReturnType<typeof setInterval> | null = null;
let nextTick = 0;
// Local mode replay recording (online mode records inside the Session).
let localReplay: Replay | null = null;
// Playback mode: recorded stream and the next frame index to step.
let playback: number[] | null = null;
let playbackAt = 0;
let playbackPaused = false;
let playbackSpeed = 1;
let playbackStep = 0; // single frames requested while paused
let simPaused = false; // offline pause menu (never set while a Session is running)
let playbackSeed = 0;
// Seek support: state snapshots keyed by frame index, taken every SNAP_EVERY frames as playback advances.
const SNAP_EVERY = 300;
let snapshots = new Map<number, Int32Array>();

function snapshotIfDue(): void {
  if (state && playbackAt % SNAP_EVERY === 0 && !snapshots.has(playbackAt)) snapshots.set(playbackAt, state.slice());
}

/** Jump playback to `target` (clamped) by restepping from the nearest earlier snapshot; posts the resulting frame. */
function seek(target: number): void {
  if (!playback || !chars) return;
  target = Math.max(0, Math.min(playback.length >> 1, Math.floor(target)));
  let from = 0;
  for (const f of snapshots.keys()) if (f <= target && f > from) from = f;
  const snap = snapshots.get(from);
  state = snap ? snap.slice() : createState(playbackSeed);
  playbackAt = from;
  const events: SimEvent[] = [];
  while (playbackAt < target) {
    inputs = [playback[playbackAt * 2]!, playback[playbackAt * 2 + 1]!];
    playbackAt++;
    events.length = 0;
    step(state, inputs, chars, (e) => events.push(e));
    snapshotIfDue();
  }
  nextTick = performance.now();
  playbackStep = 0;
  postFrame(state, events);
}

// Online mode
let session: Session | null = null;
let local: 0 | 1 = 0;
const enc = new Encoder();
let rollbackWindow: number[] = []; // timestamps of rolled-back frames in the last second
let lastStatsAt = 0;
let lastResendAt = 0;
let channel: RTCDataChannel | null = null;

function post(m: FromWorker, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(m, transfer);
}

function sendAll(msgs: Message[]): void {
  for (const m of msgs) {
    const view = encodeInto(m);
    if (channel) {
      // send() copies synchronously, so the encoder's reused buffer is safe to hand over.
      if (channel.readyState === 'open') channel.send(view as Uint8Array<ArrayBuffer>);
    } else {
      const copy = view.slice();
      post({ type: 'send', bytes: copy }, [copy.buffer]);
    }
  }
}

function receiveNet(bytes: Uint8Array): void {
  if (!session) return;
  let msg: Message;
  try { msg = decode(bytes); } catch { return; }
  const now = performance.now();
  sendAll(session.receive(msg, now));
  // Apply a rollback right away so the render catches up even if the next tick is far off.
  if (msg.type === MsgType.INPUT) {
    const events: SimEvent[] = [];
    pendingEvents = events;
    const n = session.resync();
    pendingEvents = null;
    if (n > 0) { rollbackWindow.push(now); postFrame(session.state, events); }
  }
}

function encodeInto(m: Message): Uint8Array {
  switch (m.type) {
    case MsgType.INPUT: return enc.encodeInput(m.frame, m.inputs);
    case MsgType.PING: return enc.encodePing(m.timestamp);
    case MsgType.PONG: return enc.encodePong(m.timestamp);
    case MsgType.HASH: return enc.encodeHash(m.frame, m.hash);
    case MsgType.SELECT: return enc.encodeSelect(m.character, m.stage);
    case MsgType.READY: return enc.encodeReady();
    case MsgType.START: return enc.encodeStart(m.seed, m.inputDelay);
    case MsgType.REMATCH: return enc.encodeRematch();
    case MsgType.BYE: return enc.encodeBye();
    case MsgType.FORFEIT: return enc.encodeForfeit();
  }
}

function postFrame(s: Int32Array, events: SimEvent[]): void {
  const copy = s.slice();
  post({ type: 'frame', state: copy, events }, [copy.buffer]);
}

function loop(): void {
  if (!chars) return;
  const now = performance.now();
  let n = 0;
  if (session) {
    while (now >= nextTick && n < 4) {
      const events: SimEvent[] = [];
      pendingEvents = events;
      const r = session.tick(inputs[local] | latch[local].take(), now);
      pendingEvents = null;
      sendAll(r.out);
      lastStall = r.stall;
      if (r.rolledBack > 0) rollbackWindow.push(now);
      if (r.stepped || r.rolledBack > 0) postFrame(session.state, events);
      nextTick += MS_PER_FRAME;
      n++;
    }
    if (now - lastStatsAt >= 250) {
      lastStatsAt = now;
      rollbackWindow = rollbackWindow.filter((t) => now - t < 1000);
      const stats: NetStats = {
        rtt: session.rtt(),
        rollbacks: rollbackWindow.length,
        stall: lastStall,
        status: session.connectionStatus(now),
        desynced: session.isDesynced(),
      };
      post({ type: 'stats', stats });
    }
    // While stalled the peer may be missing our inputs: resend the redundant window.
    if (n === 0 && now - lastResendAt >= 50) {
      lastResendAt = now;
      sendAll([session.resendInputs()]);
    }
  } else if (state) {
    // Catch up at most 4 frames when the tab was throttled; beyond that just resync the clock.
    while (now >= nextTick && n < 4) {
      // Offline pause menu: hold the clock where it is so no time accrues while the overlay is up.
      if (simPaused) { nextTick = now; break; }
      if (playback) {
        if (playbackPaused) {
          // Paused: hold the clock, unless a single step was requested.
          if (playbackStep === 0) { nextTick = now; break; }
          playbackStep--;
        }
        if (playbackAt * 2 >= playback.length) {
          playback = null;
          post({ type: 'replay-end' });
          break;
        }
        snapshotIfDue();
        inputs = [playback[playbackAt * 2]!, playback[playbackAt * 2 + 1]!];
        playbackAt++;
      }
      const events: SimEvent[] = [];
      const live: [number, number] = playback ? inputs : [inputs[0] | latch[0].take(), inputs[1] | latch[1].take()];
      // Versus CPU: P2's bitmask is synthesised before the step, so replay recording and the sim
      // see it as an ordinary player input.
      if (cpu && !playback) live[1] = cpu.step(state, 1);
      const frameInputs = training ? training.before(state, live) : live;
      step(state, frameInputs, chars, (e) => events.push(e));
      if (training) {
        const seq = training.advantageSeq;
        training.after(state, events);
        if (training.advantageSeq !== seq) post({ type: 'advantage', frames: training.advantage! });
      }
      localReplay?.inputs.push(frameInputs[0], frameInputs[1]);
      postFrame(state, events);
      nextTick += playback ? MS_PER_FRAME / playbackSpeed : MS_PER_FRAME;
      n++;
    }
  }
  if (now - nextTick > MS_PER_FRAME * 4) nextTick = now;
}

let pendingEvents: SimEvent[] | null = null;
let lastStall: NetStats['stall'] = 'none';

function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
  state = null;
  session = null;
  localReplay = null;
  training = null;
  cpu = null;
  playback = null;
  simPaused = false;
  snapshots = new Map();
  chars = null;
  channel?.close();
  channel = null;
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    if (m.type === 'start') {
      stop();
      chars = [parseCharacter(m.chars[0]), parseCharacter(m.chars[1])];
      state = createState(m.seed);
      // Training edits state outside step(), so its stream would not replay faithfully: record only real matches.
      training = m.training ? new Training() : null;
      // Seeded from the match seed so a versus-CPU replay steps back identically.
      // The CPU always plays P2, so it is handed P2's character: without it the CPU knows no
      // motion inputs and can never use its own specials or super.
      cpu = !m.training && m.cpu ? new Cpu(m.seed | 1, m.cpu, chars[1], chars[0]) : null;
      localReplay = training ? null : { version: 1, seed: m.seed, characters: m.characters, stage: 0, inputDelay: 0, inputs: [] };
      inputs = [0, 0];
      latch[0].reset();
      latch[1].reset();
      nextTick = performance.now();
      // 4 ms interval: the loop itself decides when a frame is due, so timer drift never changes sim speed.
      timer = setInterval(loop, 4);
    } else if (m.type === 'ping') {
      post({ type: 'ready' });
    } else if (m.type === 'training') {
      if (training) training.dummy = m.dummy;
    } else if (m.type === 'start-replay') {
      stop();
      chars = [parseCharacter(m.chars[0]), parseCharacter(m.chars[1])];
      state = createState(m.seed);
      playback = m.inputs;
      playbackSeed = m.seed;
      playbackAt = 0;
      playbackPaused = false;
      playbackSpeed = 1;
      playbackStep = 0;
      inputs = [0, 0];
      latch[0].reset();
      latch[1].reset();
      nextTick = performance.now();
      timer = setInterval(loop, 4);
    } else if (m.type === 'start-online') {
      stop();
      chars = [parseCharacter(m.chars[0]), parseCharacter(m.chars[1])];
      local = m.local;
      inputs = [0, 0];
      latch[0].reset();
      latch[1].reset();
      rollbackWindow = [];
      session = new Session({
        localPlayer: m.local,
        seed: m.seed,
        chars,
        inputDelay: m.inputDelay,
        characters: m.characters,
        onEvent: (e) => pendingEvents?.push(e),
      });
      postFrame(session.state, []);
      nextTick = performance.now();
      timer = setInterval(loop, 4);
    } else if (m.type === 'playback') {
      if (m.paused !== undefined) { playbackPaused = m.paused; playbackStep = 0; nextTick = performance.now(); }
      if (m.step && playbackPaused) playbackStep++;
      if (m.speed !== undefined && Number.isFinite(m.speed)) playbackSpeed = Math.min(4, Math.max(0.25, m.speed));
      if (m.seek !== undefined && Number.isFinite(m.seek)) seek(m.seek);
    } else if (m.type === 'pause') {
      // Online is authoritative for both peers' clocks, so pausing there is not offered.
      if (!session) { simPaused = m.paused; nextTick = performance.now(); }
    } else if (m.type === 'input') {
      if (!playback) {
        inputs = [m.p1, m.p2];
        latch[0].push(m.p1);
        latch[1].push(m.p2);
      }
    } else if (m.type === 'net') {
      receiveNet(m.bytes);
    } else if (m.type === 'channel') {
      channel = m.dc;
      channel.binaryType = 'arraybuffer';
      channel.onmessage = (ev) => receiveNet(new Uint8Array(ev.data as ArrayBuffer));
      channel.onclose = () => post({ type: 'closed' });
    } else if (m.type === 'replay') {
      const replay = session ? session.replay() : localReplay ? { ...localReplay, inputs: localReplay.inputs.slice() } : null;
      if (replay) post({ type: 'replay', replay });
    } else if (m.type === 'stop') {
      stop();
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
