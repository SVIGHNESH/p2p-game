import { loadSfxVolume, sfxGain } from '../prefs.js';
import { noise, rampGain, tone, type SfxContext } from './synth.js';

/**
 * Menu sound cues. Every one is triggered by a deliberate player action (a key, a pad button or a
 * click), so the AudioContext is always created inside a user gesture and the autoplay policy
 * never blocks it - nothing here fires from a timer or a screen transition on its own.
 */
export const UI_CUES = ['move', 'confirm', 'back', 'lock', 'toggle'] as const;
export type UiCue = (typeof UI_CUES)[number];

/** Cues fired closer together than this are dropped, so a held arrow key cannot machine-gun. */
export const UI_THROTTLE_MS = 45;

/** Synthesised menu cues, sharing the fight SFX volume preference. */
export class UiSfx {
  private ctx: SfxContext | null = null;
  private master: GainNode | null = null;
  private last = -Infinity;
  /** 0..1 linear volume; 0 skips synthesis entirely. */
  volume: number;
  /** Count of cues actually synthesised (test hook). */
  played = 0;

  constructor(volume: number, ctx?: SfxContext) {
    this.volume = volume;
    if (ctx) this.attach(ctx);
  }

  private attach(ctx: SfxContext): void {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
  }

  private ensure(): SfxContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    this.attach(new AudioContext() as unknown as SfxContext);
    return this.ctx;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx) rampGain(this.master, v, this.ctx.currentTime);
  }

  /** Play one cue. Returns true when a sound was actually started. */
  play(cue: UiCue, now = typeof performance !== 'undefined' ? performance.now() : 0): boolean {
    if (this.volume <= 0) return false;
    if (now - this.last < UI_THROTTLE_MS) return false;
    const ctx = this.ensure();
    if (!ctx) return false;
    this.last = now;
    if (ctx.state === 'suspended') void ctx.resume();
    this.synth(ctx, cue);
    this.played++;
    return true;
  }

  private synth(ctx: SfxContext, cue: UiCue): void {
    const dest = this.master!;
    switch (cue) {
      // Short, dry and quiet: the cursor blip is heard dozens of times a menu.
      case 'move':
        tone(ctx, dest, 'square', 620, 620, 0.035, 0.06);
        break;
      case 'confirm':
        tone(ctx, dest, 'square', 520, 520, 0.05, 0.12);
        tone(ctx, dest, 'square', 780, 780, 0.09, 0.1, 0.05);
        break;
      case 'back':
        tone(ctx, dest, 'triangle', 420, 220, 0.09, 0.11);
        break;
      // Locking a fighter in is the loudest menu event, so it gets a noise transient too.
      case 'lock':
        noise(ctx, dest, 0.05, 0.2, 3000);
        tone(ctx, dest, 'square', 300, 900, 0.1, 0.14);
        break;
      case 'toggle':
        tone(ctx, dest, 'sine', 900, 1200, 0.045, 0.08);
        break;
    }
  }
}

let shared: UiSfx | null = null;

/** Process-wide menu cue player, created on first use with the saved volume. */
export function uiSfx(): UiSfx {
  shared ??= new UiSfx(sfxGain(loadSfxVolume()));
  return shared;
}

/**
 * Convenience: play a cue on the shared instance. The running count is mirrored onto
 * `<html data-ui-sfx>` so E2E can assert the menus are audible without reading WebAudio.
 */
export function playUi(cue: UiCue): void {
  const ui = uiSfx();
  if (ui.play(cue) && typeof document !== 'undefined') {
    document.documentElement.dataset['uiSfx'] = String(ui.played);
  }
}

/** Apply a new volume step (0..10) to the shared instance immediately, so Settings previews itself. */
export function setUiVolumeStep(step: number): void {
  uiSfx().setVolume(sfxGain(step));
}

/** Test hook: drop the shared instance. */
export function resetUiSfx(): void {
  shared = null;
}
