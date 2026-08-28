import { describe, expect, it } from 'vitest';
import { FADE_S, LOOKAHEAD, Music, TRACKS, barSeconds, midiToFreq, notesForBar, scaleNote, trackForScreen } from '../src/audio/music.js';
import type { SfxContext } from '../src/audio/synth.js';

/** One recorded WebAudio node: linear ramps identify a music voice, oscillator starts the notes. */
interface FakeNode {
  ramps: [number, number][];
  dest: FakeNode | AudioNode | null;
  disconnected: boolean;
  gain: { value: number } & Record<string, unknown>;
}

/** Fake context recording every scheduled oscillator start and gain ramp, with a clock the test advances. */
function spyCtx(state = 'running') {
  const starts: number[] = [];
  const nodes: FakeNode[] = [];
  const node = () => {
    const n: FakeNode & Record<string, unknown> = {
      ramps: [], dest: null, disconnected: false,
      gain: { value: 0 } as never, frequency: {} as never, type: '',
      connect(d: FakeNode) { n.dest = d; },
      disconnect() { n.disconnected = true; },
      start(t: number) { starts.push(t); },
      stop() {},
    };
    const param = () => ({
      value: 0,
      setValueAtTime() {},
      exponentialRampToValueAtTime() {},
      linearRampToValueAtTime(v: number, t: number) { n.ramps.push([v, t]); },
      cancelScheduledValues() {},
    });
    n.gain = param() as never;
    n.frequency = param() as never;
    nodes.push(n);
    return n as never;
  };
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
  /** Only the per-track voices use linear ramps; note envelopes are exponential. */
  const voices = () => nodes.filter((n) => n.ramps.length > 0);
  return { ctx, starts, nodes, voices };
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

describe('Music crossfade', () => {
  it('gives the track its own voice, ramping it up from silence over FADE_S', () => {
    const { ctx, voices } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    expect(voices()).toHaveLength(1);
    expect(voices()[0]!.ramps).toEqual([[1, FADE_S]]);
    m.destroy();
  });

  it('fades the outgoing track to silence instead of letting its queued tail play at full volume', () => {
    const { ctx, voices } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    const menu = voices()[0]!;
    (ctx as { currentTime: number }).currentTime = 2;
    m.play('fight');
    expect(menu.ramps).toEqual([[1, FADE_S], [0, 2 + FADE_S]]);
    const fight = voices().find((v) => v !== menu)!;
    expect(fight.ramps).toEqual([[1, 2 + FADE_S]]);
    m.destroy();
  });

  it('schedules the new track into the new voice, so the outgoing fade cannot touch it', () => {
    const { ctx, nodes, voices } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    const menu = voices()[0]!;
    const before = nodes.length;
    m.play('fight');
    const fight = voices().find((v) => v !== menu)!;
    const queued = nodes.slice(before).filter((n) => n.dest === menu || n.dest === fight);
    expect(queued.length).toBeGreaterThan(0);
    expect(queued.every((n) => n.dest === fight)).toBe(true);
    m.destroy();
  });

  it('fades out on stop and disconnects the voice when the player is destroyed', () => {
    const { ctx, voices } = spyCtx();
    const m = new Music(0.5, ctx);
    m.play('menu');
    const menu = voices()[0]!;
    m.play(null);
    expect(menu.ramps[menu.ramps.length - 1]).toEqual([0, FADE_S]);
    m.play('fight');
    const fight = voices().find((v) => v !== menu)!;
    m.destroy();
    expect(fight.ramps[fight.ramps.length - 1]![0]).toBe(0);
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
