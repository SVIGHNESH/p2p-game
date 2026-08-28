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
  /** Optional: absent on the test fakes and on contexts that predate the node. */
  createDynamicsCompressor?(): DynamicsCompressorNode;
  sampleRate: number;
}

/**
 * Onset ramp, in seconds.
 *
 * Every voice used to open at full gain on its first sample (`setValueAtTime(gain, t)`), which is a
 * discontinuity in the waveform and is heard as a click in front of the sound - most audible on the
 * short, frequently repeated cues (block, whiff, dash, menu clicks) where the click is a real fraction
 * of the sound. ~4 ms of rise removes it and is short enough that a hit still reads as an impact.
 */
export const ATTACK_S = 0.004;

/** Exponential ramps cannot reach or leave zero, so silence is approximated. */
const SILENT = 0.0001;

/**
 * Schedule an attack/decay gain envelope on `g`: a fast exponential rise from silence to `gain`,
 * then the decay to silence over the remainder of `dur`.
 *
 * The attack is shortened for very short sounds so it never eats more than a quarter of them, and a
 * non-positive duration falls back to the old instant-on behaviour (nothing audible is scheduled).
 * Exponential ramps are used throughout so linear ramps stay reserved for the music crossfade.
 */
export function envelope(g: AudioParam, t: number, dur: number, gain: number): void {
  const a = dur > 0 ? Math.min(ATTACK_S, dur / 4) : 0;
  const peak = Math.max(gain, SILENT * 2);
  if (a > 0) {
    g.setValueAtTime(SILENT, t);
    g.exponentialRampToValueAtTime(peak, t + a);
  } else {
    g.setValueAtTime(peak, t);
  }
  g.exponentialRampToValueAtTime(0.001, t + dur);
}

/**
 * One oscillator sweeping f0 -> f1 over `dur` seconds under the shared attack/decay `envelope`.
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
  envelope(g.gain, t, dur, gain);
  o.connect(g);
  g.connect(dest);
  o.start(t);
  o.stop(t + dur);
}

/** A lowpassed burst of white noise with a linear fade baked into the buffer, under the shared attack/decay `envelope`. */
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
  envelope(g.gain, t, dur, gain);
  src.connect(f);
  f.connect(g);
  g.connect(dest);
  src.start(t);
  src.stop(t + dur);
}

/**
 * Peak threshold of the SFX limiter, in dB, and the ratio above it.
 *
 * Fight sounds are summed raw into one gain node: a heavy hit alone is 0.9 (noise) + 0.35 (tone), and a
 * KO frequently lands on the same frame as a `land` and the tail of a previous hit. Anything past 1.0 is
 * hard-clipped by the output device, which is heard as a crackle exactly on the loudest, most important
 * moments. A near-brickwall compressor in front of the destination turns that clip into a smooth duck.
 */
export const LIMIT_DB = -6;
export const LIMIT_RATIO = 20;

/**
 * Build the node a sound bus should connect to instead of `ctx.destination`.
 *
 * Returns the limiter (already connected to the destination), or the destination itself on a context
 * that has no compressor (older browsers, and the test fakes that do not implement one).
 */
export function limiter(ctx: SfxContext): AudioNode {
  if (!ctx.createDynamicsCompressor) return ctx.destination;
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = LIMIT_DB;
  c.knee.value = 0;
  c.ratio.value = LIMIT_RATIO;
  c.attack.value = 0.003;
  c.release.value = 0.15;
  c.connect(ctx.destination);
  return c;
}

/**
 * Time constant of a master-volume change, in seconds.
 *
 * Volume steps were applied with `gain.value = v`, i.e. a jump on the next sample. Settings previews
 * itself while the menu music plays, so dragging the slider stepped the gain ten times in as many
 * frames and each step was an audible zipper click on the sustained tone. Smoothing over ~20 ms is
 * short enough to feel instant and long enough to remove the discontinuity.
 */
export const VOL_RAMP_S = 0.02;

/**
 * Move a bus's master gain to `v` without a discontinuity.
 *
 * Uses `setTargetAtTime`, an exponential approach that (unlike the exponential ramps used for note
 * envelopes) can target zero, and that is not a linear ramp - so the music crossfade's voice
 * discriminator is unaffected. Contexts and test fakes without the method fall back to the old
 * instant assignment.
 */
export function rampGain(g: GainNode, v: number, now: number): void {
  const p = g.gain as AudioParam & Partial<AudioParam>;
  if (typeof p.setTargetAtTime !== 'function') {
    p.value = v;
    return;
  }
  p.cancelScheduledValues?.(now);
  p.setValueAtTime(p.value, now);
  p.setTargetAtTime(v, now, VOL_RAMP_S / 3);
}
