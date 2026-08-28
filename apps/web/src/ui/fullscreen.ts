/**
 * Fullscreen presentation.
 *
 * The arena is scaled to the window (`Fight` fits 1280x720 into innerWidth/innerHeight), so the
 * browser's own chrome was permanently eating a strip of the view: on a 1080p laptop the tab bar
 * and address bar cost ~10% of the vertical space, which the fit shaves off *both* axes. Going
 * fullscreen is the difference between a game that fills the screen and a web page that contains
 * one, and it is the last presentation control the game was missing.
 *
 * Everything here is cosmetic and outside the sim. The DOM parts are kept thin and injectable so
 * the model can be tested without a real Fullscreen API.
 */

/** The slice of `document` this module touches, so tests can pass a stub. */
export interface FsDoc {
  fullscreenElement: Element | null;
  documentElement: { requestFullscreen?: () => Promise<void>; dataset?: DOMStringMap };
  exitFullscreen?: () => Promise<void>;
}

/** False in browsers (and in jsdom) without the Fullscreen API, which hides the Settings row. */
export function fullscreenSupported(doc: FsDoc): boolean {
  return typeof doc.documentElement.requestFullscreen === 'function';
}

export function isFullscreen(doc: FsDoc): boolean {
  return doc.fullscreenElement !== null && doc.fullscreenElement !== undefined;
}

/**
 * Request or leave fullscreen, resolving to the state actually reached.
 *
 * Both calls reject when the browser refuses (no user gesture, an iframe without `allowfullscreen`,
 * a permission policy), and a rejection here must never break the screen that asked, so the
 * promise is swallowed and the real state is read back instead of assumed.
 */
export async function setFullscreen(on: boolean, doc: FsDoc): Promise<boolean> {
  try {
    if (on) await doc.documentElement.requestFullscreen?.();
    else if (isFullscreen(doc)) await doc.exitFullscreen?.();
  } catch {
    // Refused; fall through to whatever the document actually is now.
  }
  return isFullscreen(doc);
}

/** Mirror the state onto `<html data-fullscreen>` for CSS and for tests. Returns the value set. */
export function applyFullscreenFlag(on: boolean, doc: FsDoc): boolean {
  if (doc.documentElement.dataset) doc.documentElement.dataset['fullscreen'] = on ? '1' : '0';
  return on;
}

export function fullscreenLabel(on: boolean): string {
  return on ? 'On' : 'Off';
}
