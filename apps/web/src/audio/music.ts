import { loadMusicVolume, musicGain } from '../prefs.js';
import { rampGain, tone, type SfxContext } from './synth.js';

/**
 * Procedural background music (no assets).
 *
 * The game was silent outside of hit sounds and menu cues. Rather than ship an audio file, the
 * two tracks here are generated from the same oscillator used by the SFX: a bass line and a lead
 * arpeggio walked over a four-bar chord progression in a natural minor scale.
 *
 * Timing is the whole point. Notes are scheduled ahead on the *audio* clock (`tone`'s `when`
 * offset) by a 50 ms timer that only has to keep `LOOKAHEAD` seconds of music queued, so a stalled
 * main thread - a Pixi frame spike, a rollback burst - cannot make the music stutter or drift the
 * way a note-per-setTimeout player would.
 */

export const MUSIC_TRACKS = ['menu', 'fight'] as const;
export type MusicTrack = (typeof MUSIC_TRACKS)[number];

/** How far ahead of the audio clock notes are queued (seconds). Also the tail left behind by a track change. */
export const LOOKAHEAD = 0.6;
/**
 * Crossfade length for a track change or a stop (seconds).
 *
 * Scheduling ahead means the outgoing track already has up to `LOOKAHEAD` of notes committed to the
 * audio clock when the screen changes, and those notes cannot be unscheduled. Without a fade they
 * kept sounding at full volume underneath the incoming track - two different tempos and keys for
 * more than half a second on every menu -> fight transition. Each track therefore gets its own gain
 * node: the outgoing one ramps to silence over this window while the incoming one ramps up.
 */
export const FADE_S = 0.35;
/** How often the scheduler wakes to top up the queue (ms). Must be well under LOOKAHEAD. */
export const TICK_MS = 50;

/** Natural minor scale, semitone offsets from the root. */
const MINOR = [0, 2, 3, 5, 7, 8, 10];

export interface Track {
  bpm: number;
  /** Beats per bar. */
  beats: number;
  /** Root MIDI note of the progression. */
  root: number;
  /** One transposition (semitones from `root`) per bar, cycled. */
  chords: number[];
  /** Bass scale degrees, one per half beat; -1 is a rest. */
  bass: number[];
  /** Lead scale degrees, one per half beat, an octave up; -1 is a rest. */
  lead: number[];
  bassGain: number;
  leadGain: number;
}

/**
 * Both tracks share a progression shape so the menu -> fight change reads as a tempo and
 * intensity shift rather than a different piece of music.
 */
export const TRACKS: Record<MusicTrack, Track> = {
  // Slow, sparse, mostly bass: it plays under menus and must never compete with the cursor cues.
  menu: {
    bpm: 84, beats: 4, root: 45, chords: [0, 0, -4, -2],
    bass: [0, -1, 4, -1, 0, -1, 2, -1],
    lead: [-1, -1, 4, -1, 2, -1, -1, 0],
    bassGain: 0.09, leadGain: 0.045,
  },
  // Driving eighths under the fight; the lead only lands on off-beats so it stays out of the hits.
  fight: {
    bpm: 148, beats: 4, root: 45, chords: [0, 3, -2, -4],
    bass: [0, 0, 4, 0, 0, 0, 6, 4],
    lead: [7, -1, 4, 6, -1, 4, 2, -1],
    bassGain: 0.075, leadGain: 0.04,
  },
};

/** MIDI note number to frequency in Hz. */
export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** MIDI note for `degree` steps up the natural minor scale from `root` (degrees wrap into octaves). */
export function scaleNote(root: number, degree: number): number {
  const oct = Math.floor(degree / MINOR.length);
  return root + oct * 12 + MINOR[degree - oct * MINOR.length]!;
}

export interface Note {
  /** Offset from the start of the bar, in beats. */
  beat: number;
  /** Length in beats. */
  beats: number;
  freq: number;
  gain: number;
  type: OscillatorType;
}

/**
 * The notes of bar `bar` (0-based, unbounded - the progression cycles). Pure: the same bar index
 * always yields the same notes, which is what makes the scheduler testable without WebAudio.
 */
export function notesForBar(track: Track, bar: number): Note[] {
  const chord = track.chords[((bar % track.chords.length) + track.chords.length) % track.chords.length]!;
  const root = track.root + chord;
  const out: Note[] = [];
  for (let i = 0; i < track.bass.length; i++) {
    const d = track.bass[i]!;
    if (d < 0) continue;
    out.push({ beat: i * 0.5, beats: 0.45, freq: midiToFreq(scaleNote(root, d)), gain: track.bassGain, type: 'triangle' });
  }
  for (let i = 0; i < track.lead.length; i++) {
    const d = track.lead[i]!;
    if (d < 0) continue;
    out.push({ beat: i * 0.5, beats: 0.4, freq: midiToFreq(scaleNote(root + 24, d)), gain: track.leadGain, type: 'square' });
  }
  return out;
}

/** Seconds one bar of `track` lasts. */
export function barSeconds(track: Track): number {
  return (track.beats * 60) / track.bpm;
}

/**
 * Looping music player. `play(id)` switches tracks, `play(null)` stops. Stopping only stops
 * *scheduling*: up to `LOOKAHEAD` seconds of already-queued notes are still committed to the audio
 * clock, so the outgoing track is faded to silence over `FADE_S` on its own gain node rather than
 * left to play out under whatever comes next.
 */
export class Music {
  private ctx: SfxContext | null = null;
  private master: GainNode | null = null;
  /** Gain node the current track's notes are scheduled into; fades out when the track changes. */
  private voice: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private track: Track | null = null;
  /** Audio-clock time of the next bar still to be queued. */
  private nextBar = 0;
  private bar = 0;
  /** 0..1 linear volume; 0 stops the player entirely. */
  volume: number;
  /** Currently playing track id, null when stopped (test hook). */
  current: MusicTrack | null = null;
  /** Count of notes actually scheduled (test hook). */
  scheduled = 0;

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

  /** Lazily create the AudioContext; only ever called from a user gesture or a screen change after one. */
  private ensure(): SfxContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    this.attach(new AudioContext() as unknown as SfxContext);
    return this.ctx;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx) rampGain(this.master, v, this.ctx.currentTime);
    if (v <= 0) this.play(null);
  }

  /** Switch to `id`, restarting the progression; `null` stops. Re-playing the current track is a no-op. */
  play(id: MusicTrack | null): void {
    if (id !== null && id === this.current) return;
    if (id === null || this.volume <= 0) {
      this.current = null;
      this.track = null;
      this.stopTimer();
      if (this.ctx) this.fadeOutVoice(this.ctx);
      return;
    }
    this.current = id;
    const ctx = this.ensure();
    if (!ctx) { this.current = null; return; }
    if (ctx.state === 'suspended') void ctx.resume();
    this.fadeOutVoice(ctx);
    this.startVoice(ctx);
    this.track = TRACKS[id];
    this.bar = 0;
    this.nextBar = 0; // resynced to the audio clock on the first tick
    this.tick();
    if (this.timer === null && typeof setInterval !== 'undefined') {
      this.timer = setInterval(() => this.tick(), TICK_MS);
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
  }

  /** Fresh gain node for the incoming track, silent and ramping up over the crossfade. */
  private startVoice(ctx: SfxContext): void {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_S);
    g.connect(this.master!);
    this.voice = g;
  }

  /**
   * Ramp the outgoing track to silence and let its already-committed notes play out under the fade.
   * The node is disconnected once the last of those notes can no longer be sounding.
   */
  private fadeOutVoice(ctx: SfxContext): void {
    const g = this.voice;
    if (!g) return;
    this.voice = null;
    const t = ctx.currentTime;
    g.gain.cancelScheduledValues?.(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(0, t + FADE_S);
    if (typeof setTimeout !== 'undefined') {
      this.fades.push(setTimeout(() => g.disconnect(), (Math.max(FADE_S, LOOKAHEAD) + 0.1) * 1000));
    }
  }

  /** Pending disconnects for faded-out voices, so destroy() does not leave them behind. */
  private readonly fades: ReturnType<typeof setTimeout>[] = [];

  /** Queue every bar that starts within the lookahead window. Safe to call at any rate. */
  tick(): void {
    const ctx = this.ctx;
    const track = this.track;
    if (!ctx || !track || this.volume <= 0) return;
    // A context blocked by the autoplay policy has a frozen clock; wait rather than queue into the past.
    if (ctx.state === 'suspended') { void ctx.resume(); this.nextBar = 0; return; }
    const dur = barSeconds(track);
    const beat = 60 / track.bpm;
    if (this.nextBar < ctx.currentTime) this.nextBar = ctx.currentTime + 0.05;
    while (this.nextBar < ctx.currentTime + LOOKAHEAD) {
      const base = this.nextBar - ctx.currentTime;
      for (const n of notesForBar(track, this.bar)) {
        tone(ctx, this.voice ?? this.master!, n.type, n.freq, n.freq, n.beats * beat, n.gain, base + n.beat * beat);
        this.scheduled++;
      }
      this.bar++;
      this.nextBar += dur;
    }
  }

  destroy(): void {
    this.stopTimer();
    if (this.ctx) this.fadeOutVoice(this.ctx);
    for (const t of this.fades) clearTimeout(t);
    this.fades.length = 0;
    this.voice?.disconnect();
    this.voice = null;
    this.track = null;
    this.current = null;
  }
}

let shared: Music | null = null;

/** Process-wide music player, created on first use with the saved volume. */
export function music(): Music {
  shared ??= new Music(musicGain(loadMusicVolume()));
  return shared;
}

/** Screen name (App's `Screen.name`) to the track that should be playing under it. */
export function trackForScreen(name: string): MusicTrack | null {
  if (name === 'loading') return null;
  return name === 'fight' || name === 'online-fight' || name === 'replay' ? 'fight' : 'menu';
}

/**
 * Switch the shared player to the track for `screen`. The current track is mirrored onto
 * `<html data-music>` so E2E can assert the music follows the screen without reading WebAudio.
 */
export function playScreenMusic(screen: string): void {
  const m = music();
  m.play(trackForScreen(screen));
  if (typeof document !== 'undefined') document.documentElement.dataset['music'] = m.current ?? 'off';
}

/** Apply a new volume step (0..10) to the shared player immediately, so Settings previews itself. */
export function setMusicVolumeStep(step: number): void {
  music().setVolume(musicGain(step));
}

/** Test hook: drop the shared instance. */
export function resetMusic(): void {
  shared?.destroy();
  shared = null;
}
