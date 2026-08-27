/**
 * Shared WebAudio primitives for the game's procedural sound (no assets).
 * Both the fight SFX (`sfx.ts`) and the menu cues (`ui.ts`) build every sound from these two
 * generators, so a change to the envelope shape is felt everywhere at once.
 */

/**
 * Minimal audio context surface used by the synths, so tests can pass a fake.
 * Real code passes a WebAudio AudioContext.
 */
export interface SfxContext {
  currentTime: number;
  state: string;
  destination: AudioNode;
  resume(): Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer;
  createBufferSource(): AudioBufferSourceNode;
  createBiquadFilter(): BiquadFilterNode;
  sampleRate: number;
}

/**
 * One oscillator sweeping f0 -> f1 over `dur` seconds under an exponential decay to silence.
 * `when` offsets the start from now, so a two-note cue is scheduled on the audio clock rather
 * than with setTimeout (which drifts under main-thread load).
 */
export function tone(
  ctx: SfxContext,
  dest: AudioNode,
  type: OscillatorType,
  f0: number,
  f1: number,
  dur: number,
  gain: number,
  when = 0,
): void {
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g);
  g.connect(dest);
  o.start(t);
  o.stop(t + dur);
}

/** A lowpassed burst of white noise with a linear fade baked into the buffer plus a decaying gain. */
export function noise(ctx: SfxContext, dest: AudioNode, dur: number, gain: number, cutoff: number, when = 0): void {
  const t = ctx.currentTime + when;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f);
  f.connect(g);
  g.connect(dest);
  src.start(t);
  src.stop(t + dur);
}
