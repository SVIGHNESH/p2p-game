import type { SimEvent } from '@gamep2p/sim';
import { limiter, noise, rampGain, tone, type SfxContext } from './synth.js';

export type { SfxContext };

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
    // Through the limiter, never straight to the destination: overlapping impacts sum past full scale.
    this.master.connect(limiter(ctx));
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx) rampGain(this.master, v, this.ctx.currentTime);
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

  private t(ctx: SfxContext, type: OscillatorType, f0: number, f1: number, dur: number, gain: number, when = 0): void {
    tone(ctx, this.master!, type, f0, f1, dur, gain, when);
  }

  private n(ctx: SfxContext, dur: number, gain: number, cutoff: number): void {
    noise(ctx, this.master!, dur, gain, cutoff);
  }

  private synth(ctx: SfxContext, type: SfxType, data: number): void {
    switch (type) {
      case 'hit': {
        const heavy = data >= 90;
        this.n(ctx, heavy ? 0.18 : 0.09, heavy ? 0.9 : 0.6, heavy ? 900 : 1800);
        this.t(ctx, 'square', heavy ? 160 : 260, 40, heavy ? 0.16 : 0.08, 0.35);
        break;
      }
      case 'block':
        this.n(ctx, 0.06, 0.35, 3500);
        this.t(ctx, 'triangle', 700, 500, 0.06, 0.25);
        break;
      case 'whiff':
        this.n(ctx, 0.08, 0.18, 2500);
        break;
      case 'throw':
        this.n(ctx, 0.14, 0.7, 1200);
        this.t(ctx, 'sawtooth', 120, 50, 0.14, 0.3);
        break;
      case 'ko':
        this.n(ctx, 0.5, 1, 700);
        this.t(ctx, 'sawtooth', 220, 30, 0.6, 0.5);
        break;
      case 'round_start':
        this.t(ctx, 'square', 440, 440, 0.08, 0.2);
        this.t(ctx, 'square', 660, 660, 0.14, 0.2, 0.11);
        break;
      case 'jump':
        this.t(ctx, 'sine', 300, 600, 0.08, 0.12);
        break;
      case 'land':
        this.n(ctx, 0.05, 0.25, 600);
        break;
      case 'dash':
        this.n(ctx, 0.07, 0.15, 4000);
        break;
    }
  }
}
