import { describe, expect, it } from 'vitest';
import { LOOKAHEAD, Music, TRACKS, barSeconds, midiToFreq, notesForBar, scaleNote, trackForScreen } from '../src/audio/music.js';
import type { SfxContext } from '../src/audio/synth.js';

/** Fake context recording every scheduled oscillator start, with a clock the test advances. */
function spyCtx(state = 'running') {
  const starts: number[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect() {}, start(t: number) { starts.push(t); }, stop() {}, gain: param(), frequency: param(), type: '' }) as never;
  const ctx: SfxContext = {
    currentTime: 0,
    state,
    sampleRate: 48000,
    destination: {} as AudioNode,
    resume: async () => {},
    createOscillator: node,
    createGain: node,
    createBufferSource: node,
    createBiquadFilter: node,
    createBuffer: (_c, len) => ({ getChannelData: () => new Float32Array(len) }) as never,
  };
  return { ctx, starts };
}

describe('music theory helpers', () => {
  it('maps MIDI to concert pitch', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 9);
    expect(midiToFreq(57)).toBeCloseTo(220, 9);
  });

  it('walks the natural minor scale across octaves', () => {
    expect(scaleNote(45, 0)).toBe(45);
    expect(scaleNote(45, 2)).toBe(48);
    expect(scaleNote(45, 7)).toBe(57); // one octave up
    expect(scaleNote(45, 8)).toBe(59);
  });
});

describe('notesForBar', () => {
  it('is pure: the same bar index always yields the same notes', () => {
    expect(notesForBar(TRACKS.fight, 3)).toEqual(notesForBar(TRACKS.fight, 3));
  });

  it('cycles the chord progression, so bar N and bar N+len are identical', () => {
    const len = TRACKS.menu.chords.length;
    expect(notesForBar(TRACKS.menu, 1)).toEqual(notesForBar(TRACKS.menu, 1 + len));
    expect(notesForBar(TRACKS.menu, 1)).not.toEqual(notesForBar(TRACKS.menu, 2));
  });

  it('emits one note per non-rest step and keeps every note inside its bar', () => {
    for (const t of Object.values(TRACKS)) {
      const rests = [...t.bass, ...t.lead].filter((d) => d < 0).length;
      const notes = notesForBar(t, 0);
      expect(notes).toHaveLength(t.bass.length + t.lead.length - rests);
      for (const n of notes) expect(n.beat + n.beats).toBeLessThanOrEqual(t.beats);
    }
  });

  it('puts the lead above the bass', () => {
    const notes = notesForBar(TRACKS.fight, 0);
    const bass = notes.filter((n) => n.type === 'triangle');
    const lead = notes.filter((n) => n.type === 'square');
    expect(Math.max(...bass.map((n) => n.freq))).toBeLessThan(Math.min(...lead.map((n) => n.freq)));
  });
});

describe('Music scheduler', () => {
  it('queues whole bars ahead of the audio clock and never twice', () => {
    const { ctx, starts } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('fight');
    const perBar = notesForBar(TRACKS.fight, 0).length;
    const bars = Math.ceil(LOOKAHEAD / barSeconds(TRACKS.fight));
    expect(m.scheduled).toBe(perBar * bars);
    for (const t of starts) expect(t).toBeLessThan(ctx.currentTime + LOOKAHEAD + barSeconds(TRACKS.fight));
    // No clock movement: nothing new to queue.
    m.tick();
    expect(m.scheduled).toBe(perBar * bars);
    m.destroy();
  });

  it('keeps the queue topped up as the clock advances', () => {
    const { ctx } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    const first = m.scheduled;
    (ctx as { currentTime: number }).currentTime += barSeconds(TRACKS.menu) * 2;
    m.tick();
    expect(m.scheduled).toBeGreaterThan(first);
    m.destroy();
  });

  it('schedules nothing while the context is blocked by the autoplay policy', () => {
    const { ctx } = spyCtx('suspended');
    const m = new Music(0.5, ctx);
    m.play('menu');
    expect(m.scheduled).toBe(0);
    expect(m.current).toBe('menu');
    // ...and starts as soon as the browser lets the context run.
    (ctx as { state: string }).state = 'running';
    m.tick();
    expect(m.scheduled).toBeGreaterThan(0);
    m.destroy();
  });

  it('is silent at volume 0 and reports no track', () => {
    const { ctx } = spyCtx();
    const m = new Music(0, ctx);
    m.play('fight');
    expect(m.scheduled).toBe(0);
    expect(m.current).toBeNull();
  });

  it('restarts the progression on a track change and stops on null', () => {
    const { ctx } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    m.play('fight');
    expect(m.current).toBe('fight');
    const after = m.scheduled;
    m.play(null);
    (ctx as { currentTime: number }).currentTime += 10;
    m.tick();
    expect(m.scheduled).toBe(after);
    expect(m.current).toBeNull();
    m.destroy();
  });

  it('re-playing the current track does not restart it', () => {
    const { ctx } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    const after = m.scheduled;
    m.play('menu');
    expect(m.scheduled).toBe(after);
    m.destroy();
  });
});

describe('trackForScreen', () => {
  it('plays the fight track only under an arena', () => {
    expect(trackForScreen('fight')).toBe('fight');
    expect(trackForScreen('online-fight')).toBe('fight');
    expect(trackForScreen('replay')).toBe('fight');
  });

  it('plays the menu track everywhere else and nothing while loading', () => {
    expect(trackForScreen('loading')).toBeNull();
    for (const s of ['title', 'select', 'lobby', 'settings', 'results', 'online-results', 'replay-results']) {
      expect(trackForScreen(s)).toBe('menu');
    }
  });
});
