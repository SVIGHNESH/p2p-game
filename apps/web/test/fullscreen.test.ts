import { describe, expect, it, vi } from 'vitest';
import { applyFullscreenFlag, fullscreenLabel, fullscreenSupported, isFullscreen, setFullscreen, type FsDoc } from '../src/ui/fullscreen.js';
import { loadFullscreen, saveFullscreen } from '../src/prefs.js';
import { OPTION_IDS, SETTINGS_ROWS, settingsEdit } from '../src/ui/settingsNav.js';

/** A stub Fullscreen API that behaves like the browser's: requests can be refused. */
function stubDoc(opts: { refuse?: boolean; supported?: boolean } = {}): FsDoc & { dataset: DOMStringMap } {
  const dataset = {} as DOMStringMap;
  const doc: FsDoc & { dataset: DOMStringMap } = {
    fullscreenElement: null,
    dataset,
    documentElement: {
      dataset,
      ...(opts.supported === false ? {} : {
        requestFullscreen: async () => {
          if (opts.refuse) throw new Error('gesture required');
          doc.fullscreenElement = {} as Element;
        },
      }),
    },
    exitFullscreen: async () => { doc.fullscreenElement = null; },
  };
  return doc;
}

describe('fullscreenSupported', () => {
  it('is false without the API', () => {
    expect(fullscreenSupported(stubDoc({ supported: false }))).toBe(false);
    expect(fullscreenSupported(stubDoc())).toBe(true);
  });
});

describe('setFullscreen', () => {
  it('enters and leaves, reporting the state reached', async () => {
    const doc = stubDoc();
    expect(await setFullscreen(true, doc)).toBe(true);
    expect(isFullscreen(doc)).toBe(true);
    expect(await setFullscreen(false, doc)).toBe(false);
    expect(isFullscreen(doc)).toBe(false);
  });

  it('reports the real state when the browser refuses instead of assuming success', async () => {
    const doc = stubDoc({ refuse: true });
    expect(await setFullscreen(true, doc)).toBe(false);
  });

  it('does not call exitFullscreen when already windowed', async () => {
    const doc = stubDoc();
    const exit = vi.fn(async () => {});
    doc.exitFullscreen = exit;
    expect(await setFullscreen(false, doc)).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('applyFullscreenFlag', () => {
  it('mirrors the state onto the root dataset', () => {
    const doc = stubDoc();
    applyFullscreenFlag(true, doc);
    expect(doc.dataset['fullscreen']).toBe('1');
    applyFullscreenFlag(false, doc);
    expect(doc.dataset['fullscreen']).toBe('0');
  });
});

describe('fullscreenLabel', () => {
  it('reads as a switch', () => {
    expect(fullscreenLabel(true)).toBe('On');
    expect(fullscreenLabel(false)).toBe('Off');
  });
});

describe('the fullscreen preference', () => {
  it('round-trips and defaults to off', () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadFullscreen(s)).toBe(false);
    saveFullscreen(true, s);
    expect(loadFullscreen(s)).toBe(true);
    saveFullscreen(false, s);
    expect(loadFullscreen(s)).toBe(false);
  });
});

describe('the Settings row', () => {
  it('is the last option row', () => {
    expect(OPTION_IDS[OPTION_IDS.length - 1]).toBe('fullscreen');
  });
  it('is a switch, so every edit press flips it', () => {
    const row = SETTINGS_ROWS.find((r) => r.kind === 'option' && r.id === 'fullscreen')!;
    for (const nav of ['left', 'right', 'ok'] as const) {
      expect(settingsEdit(row, nav)).toEqual({ kind: 'toggle', id: 'fullscreen' });
    }
    expect(settingsEdit(row, 'up')).toEqual({ kind: 'move', dir: -1 });
  });
});
