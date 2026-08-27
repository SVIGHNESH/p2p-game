import type { SimEvent } from '@gamep2p/sim';

/**
 * Minimal audio context surface used by Sfx, so tests can pass a fake.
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

/** Event types that produce a sound. */
export const SFX_TYPES = ['hit', 'block', 'whiff', 'throw', 'ko', 'round_start', 'jump', 'land', 'dash'] as const;
export type SfxType = (typeof SFX_TYPES)[number];

const SOUNDED = new Set<string>(SFX_TYPES);
/** How many recent (frame,type,player) keys to remember. Rollbacks never reach further back than ~8 frames, so this is generous. */
const HISTORY = 512;

/**
 * Rollback-safe sound effects synthesised with WebAudio (no assets).
 * Every sim event is keyed by (frame, type, player); a key plays at most once, so frames that are
 * re-simulated after a rollback never re-trigger their sounds. Mispredicted sounds are not retracted (SPEC 3).
 */
export class Sfx {
  private seen = new Set<string>();
  private order: string[] = [];
  private master: GainNode | null = null;
  private ctx: SfxContext | null = null;
  /** 0..1 linear volume; 0 skips synthesis entirely. */
  volume: number;
  /** Count of sounds actually triggered (test hook). */
  played = 0;

  constructor(volume: number, ctx?: SfxContext) {
    this.volume = volume;
    if (ctx) this.attach(ctx);
  }

  /** Lazily create the AudioContext (must happen after a user gesture to avoid the autoplay block). */
  private ensure(): SfxContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    this.attach(new AudioContext() as unknown as SfxContext);
    return this.ctx;
  }

  private attach(ctx: SfxContext): void {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  /** Feed one frame's events. Returns how many sounds were started. */
  play(events: SimEvent[]): number {
    let n = 0;
    for (const e of events) {
      if (!SOUNDED.has(e.type)) continue;
      const key = `${e.frame}:${e.type}:${e.player}`;
      if (this.seen.has(key)) continue;
      this.remember(key);
      if (this.volume <= 0) continue;
      const ctx = this.ensure();
      if (!ctx) continue;
      if (ctx.state === 'suspended') void ctx.resume();
      this.synth(ctx, e.type as SfxType, e.data);
      n++;
      this.played++;
    }
    return n;
  }

  /** Forget history (new match). */
  reset(): void {
    this.seen.clear();
    this.order = [];
  }

  destroy(): void {
    const c = this.ctx as unknown as { close?: () => Promise<void> } | null;
    if (c?.close) void c.close();
    this.ctx = null;
    this.master = null;
  }

  private remember(key: string): void {
    this.seen.add(key);
    this.order.push(key);
    if (this.order.length > HISTORY) this.seen.delete(this.order.shift()!);
  }

  private tone(ctx: SfxContext, type: OscillatorType, f0: number, f1: number, dur: number, gain: number): void {
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.master!);
    o.start(t);
    o.stop(t + dur);
  }

  private noise(ctx: SfxContext, dur: number, gain: number, cutoff: number): void {
    const t = ctx.currentTime;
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
    g.connect(this.master!);
    src.start(t);
    src.stop(t + dur);
  }

  private synth(ctx: SfxContext, type: SfxType, data: number): void {
    switch (type) {
      case 'hit': {
        const heavy = data >= 90;
        this.noise(ctx, heavy ? 0.18 : 0.09, heavy ? 0.9 : 0.6, heavy ? 900 : 1800);
        this.tone(ctx, 'square', heavy ? 160 : 260, 40, heavy ? 0.16 : 0.08, 0.35);
        break;
      }
      case 'block':
        this.noise(ctx, 0.06, 0.35, 3500);
        this.tone(ctx, 'triangle', 700, 500, 0.06, 0.25);
        break;
      case 'whiff':
        this.noise(ctx, 0.08, 0.18, 2500);
        break;
      case 'throw':
        this.noise(ctx, 0.14, 0.7, 1200);
        this.tone(ctx, 'sawtooth', 120, 50, 0.14, 0.3);
        break;
      case 'ko':
        this.noise(ctx, 0.5, 1, 700);
        this.tone(ctx, 'sawtooth', 220, 30, 0.6, 0.5);
        break;
      case 'round_start':
        this.tone(ctx, 'square', 440, 440, 0.08, 0.2);
        setTimeout(() => this.tone(ctx, 'square', 660, 660, 0.14, 0.2), 110);
        break;
      case 'jump':
        this.tone(ctx, 'sine', 300, 600, 0.08, 0.12);
        break;
      case 'land':
        this.noise(ctx, 0.05, 0.25, 600);
        break;
      case 'dash':
        this.noise(ctx, 0.07, 0.15, 4000);
        break;
    }
  }
}
