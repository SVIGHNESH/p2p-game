import { describe, expect, it } from 'vitest';
import { MUSIC_VOLUME_DEFAULT, clampCpuDifficulty, clampMusicVolume, loadMusicVolume, musicGain, saveMusicVolume, clampInputDelay, loadCpuDifficulty, loadInputDelay, nextCpuDifficulty, saveCpuDifficulty, saveInputDelay } from '../src/prefs.js';

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('input delay prefs', () => {
  it('defaults to 2 and clamps to 0..5', () => {
    expect(loadInputDelay(mem())).toBe(2);
    expect(clampInputDelay('9')).toBe(5);
    expect(clampInputDelay(-3)).toBe(0);
    expect(clampInputDelay('abc')).toBe(2);
    expect(clampInputDelay(3.4)).toBe(3);
  });
  it('round-trips through storage', () => {
    const s = mem();
    expect(saveInputDelay(4, s)).toBe(4);
    expect(loadInputDelay(s)).toBe(4);
    saveInputDelay(11, s);
    expect(loadInputDelay(s)).toBe(5);
  });
});

describe('show hitboxes pref', () => {
  it('defaults off and round-trips', async () => {
    const { loadShowHitboxes, saveShowHitboxes } = await import('../src/prefs.js');
    const s = mem();
    expect(loadShowHitboxes(s)).toBe(false);
    expect(saveShowHitboxes(true, s)).toBe(true);
    expect(loadShowHitboxes(s)).toBe(true);
    saveShowHitboxes(false, s);
    expect(loadShowHitboxes(s)).toBe(false);
  });
});

describe('render scale pref', () => {
  it('defaults to auto, rejects unknown values and resolves to a renderer resolution', async () => {
    const { clampRenderScale, loadRenderScale, saveRenderScale, resolveRenderScale, renderScaleLabel } = await import('../src/prefs.js');
    const s = mem();
    expect(loadRenderScale(s)).toBe(0);
    expect(clampRenderScale('0.6')).toBe(0);
    expect(clampRenderScale('abc')).toBe(0);
    expect(saveRenderScale(0.75, s)).toBe(0.75);
    expect(loadRenderScale(s)).toBe(0.75);
    expect(resolveRenderScale(0, 3)).toBe(3);
    expect(resolveRenderScale(0, 1.25)).toBe(1.25);
    expect(resolveRenderScale(0.5, 3)).toBe(0.5);
    expect(renderScaleLabel(0)).toBe('AUTO');
    expect(renderScaleLabel(1.5)).toBe('150%');
  });

  it('auto resolution follows the CSS fit scale, quantised and clamped', async () => {
    const { resolveRenderScale, MAX_AUTO_RESOLUTION } = await import('../src/prefs.js');
    // A 1920x1080 window at dpr 1 displays the 1280x720 canvas at 1.5x, so AUTO must render 1.5x.
    expect(resolveRenderScale(0, 1, 1.5)).toBe(1.5);
    // Never below 1: a small window must not make the game blurrier than its logical size.
    expect(resolveRenderScale(0, 1, 0.4)).toBe(1);
    // Quantised up to quarter steps so a drag-resize does not reallocate on every event.
    expect(resolveRenderScale(0, 1, 1.31)).toBe(1.5);
    expect(resolveRenderScale(0, 1, 1.25)).toBe(1.25);
    // Clamped: a 4K fullscreen view at dpr 2 would otherwise ask for 6x.
    expect(resolveRenderScale(0, 2, 3)).toBe(MAX_AUTO_RESOLUTION);
    // Degenerate inputs fall back to 1x rather than producing a zero-sized backing store.
    expect(resolveRenderScale(0, 0, 1)).toBe(1);
    expect(resolveRenderScale(0, Number.NaN, Number.NaN)).toBe(1);
    // An explicit percentage is a fixed multiplier and ignores the fit entirely.
    expect(resolveRenderScale(0.5, 1, 2)).toBe(0.5);
    expect(resolveRenderScale(2, 2, 2)).toBe(2);
  });
});

describe('sfx volume pref', () => {
  it('defaults to 7, clamps to 0..10 and maps to a gain', async () => {
    const { loadSfxVolume, saveSfxVolume, clampSfxVolume, sfxGain } = await import('../src/prefs.js');
    const s = mem();
    expect(loadSfxVolume(s)).toBe(7);
    expect(clampSfxVolume('x')).toBe(7);
    expect(saveSfxVolume(15, s)).toBe(10);
    expect(loadSfxVolume(s)).toBe(10);
    expect(sfxGain(0)).toBe(0);
    expect(sfxGain(10)).toBe(1);
    expect(sfxGain(5)).toBeCloseTo(0.25);
  });
});

describe('stage pref', () => {
  it('defaults to 0, rejects out-of-range values and round-trips', async () => {
    const { loadStage, saveStage } = await import('../src/prefs.js');
    const { clampStage, STAGE_COUNT, stageRng } = await import('../src/render/stages.js');
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    expect(loadStage(storage)).toBe(0);
    expect(saveStage(2, storage)).toBe(2);
    expect(loadStage(storage)).toBe(2);
    store.set('gamep2p.stage.v1', '9');
    expect(loadStage(storage)).toBe(0);
    expect(STAGE_COUNT).toBe(3);
    expect(clampStage(1)).toBe(1);
    expect(clampStage(3)).toBe(0);
    expect(clampStage(-1)).toBe(0);
    expect(clampStage('x')).toBe(0);
    // Deterministic silhouettes: same seed, same sequence.
    const a = stageRng(7); const b = stageRng(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe('cpu difficulty', () => {
  it('defaults to normal and round-trips a valid value', () => {
    const s = mem();
    expect(loadCpuDifficulty(s)).toBe('normal');
    saveCpuDifficulty('hard', s);
    expect(loadCpuDifficulty(s)).toBe('hard');
  });

  it('falls back to normal for junk', () => {
    expect(clampCpuDifficulty('impossible')).toBe('normal');
    expect(clampCpuDifficulty(null)).toBe('normal');
  });

  it('cycles easy -> normal -> hard -> easy', () => {
    expect(nextCpuDifficulty('easy')).toBe('normal');
    expect(nextCpuDifficulty('normal')).toBe('hard');
    expect(nextCpuDifficulty('hard')).toBe('easy');
  });
});

describe('music volume', () => {
  it('defaults to a level under the SFX and round-trips a step', () => {
    const s = mem();
    expect(loadMusicVolume(s)).toBe(MUSIC_VOLUME_DEFAULT);
    expect(saveMusicVolume(9, s)).toBe(9);
    expect(loadMusicVolume(s)).toBe(9);
  });

  it('clamps out-of-range and unparseable steps', () => {
    expect(clampMusicVolume(99)).toBe(10);
    expect(clampMusicVolume(-3)).toBe(0);
    expect(clampMusicVolume('loud')).toBe(MUSIC_VOLUME_DEFAULT);
    expect(clampMusicVolume(4.4)).toBe(4);
  });

  it('maps step 0 to silence and rises monotonically', () => {
    expect(musicGain(0)).toBe(0);
    for (let i = 1; i < 10; i++) expect(musicGain(i)).toBeLessThan(musicGain(i + 1));
    expect(musicGain(10)).toBeLessThan(1);
  });
});
