import { useEffect, useRef, useState } from 'react';
import { INPUT_DELAY_MAX, INPUT_DELAY_MIN, MUSIC_VOLUME_MAX, MUSIC_VOLUME_MIN, RENDER_SCALES, SFX_VOLUME_MAX, SFX_VOLUME_MIN, loadInputDelay, loadMusicVolume, loadRenderScale, loadSfxVolume, loadShowHitboxes, renderScaleLabel, saveInputDelay, saveMusicVolume, saveRenderScale, saveSfxVolume, saveShowHitboxes, loadMotion, saveMotion, saveFullscreen, type RenderScale } from '../prefs.js';
import { playUi, setUiVolumeStep } from '../audio/ui.js';
import { playScreenMusic, setMusicVolumeStep } from '../audio/music.js';
import { ACTIONS, keyLabel, loadBindings, saveBindings, type Action, type Bindings } from '../input/bindings.js';
import { NAV, pollPads } from '../input/padNav.js';
import { applyReducedMotion, motionLabel, nextMotion, resolveMotion, systemReducedMotion, type MotionPref } from './motion.js';
import { applyFullscreenFlag, fullscreenLabel, fullscreenSupported, isFullscreen, setFullscreen } from './fullscreen.js';
import { SETTINGS_ROWS, moveColumn, moveRow, navForKey, settingsEdit, type NavKey, type OptionId } from './settingsNav.js';

/** Controls remapping: click a key cell, press the new key. Saved to localStorage. */
export function Settings({ back }: { back: () => void }) {
  const [b, setB] = useState<[Bindings, Bindings]>(loadBindings);
  const [listening, setListening] = useState<{ p: 0 | 1; a: Action } | null>(null);
  const [delay, setDelay] = useState<number>(loadInputDelay);
  const bumpDelay = (d: number) => { playUi('toggle'); setDelay(saveInputDelay(delay + d)); };
  const [boxes, setBoxes] = useState<boolean>(loadShowHitboxes);
  const toggleBoxes = () => { playUi('toggle'); setBoxes(saveShowHitboxes(!boxes)); };
  const [scale, setScale] = useState<RenderScale>(loadRenderScale);
  const scaleIdx = RENDER_SCALES.indexOf(scale);
  const bumpScale = (d: number) => { playUi('toggle'); setScale(saveRenderScale(RENDER_SCALES[scaleIdx + d] ?? scale)); };
  const [volume, setVolume] = useState<number>(loadSfxVolume);
  // Menu cues share this volume, so the new level is applied and previewed on the spot.
  const bumpVolume = (d: number) => {
    const v = saveSfxVolume(volume + d);
    setVolume(v);
    setUiVolumeStep(v);
    playUi('toggle');
  };
  const [musicVol, setMusicVol] = useState<number>(loadMusicVolume);
  // The music is playing right now, so a bump has to be audible immediately; re-arming the track
  // covers raising the volume back off 0, which stops the player.
  const bumpMusic = (d: number) => {
    const v = saveMusicVolume(musicVol + d);
    setMusicVol(v);
    setMusicVolumeStep(v);
    playScreenMusic('settings');
    playUi('toggle');
  };

  // Fullscreen is the only option whose real state lives in the browser, not in the preference:
  // the user can leave it with Esc or F11 at any time, so the row mirrors document.fullscreenElement
  // and the stored value is only the wish App restores on the next gesture.
  const [full, setFull] = useState<boolean>(() => isFullscreen(document));
  useEffect(() => {
    const sync = () => setFull(applyFullscreenFlag(isFullscreen(document), document));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggleFull = () => {
    playUi('toggle');
    // Store the state actually reached, not the one asked for: a refused request must not leave a
    // preference claiming fullscreen that App would then retry on every load.
    void setFullscreen(!full, document).then((now) => { saveFullscreen(now); setFull(applyFullscreenFlag(now, document)); });
  };

  const [motionPref, setMotionPref] = useState<MotionPref>(loadMotion);
  // Applied on the spot: the screen transition out of Settings should already obey the new value.
  const bumpMotion = (d: -1 | 1) => {
    const m = saveMotion(nextMotion(motionPref, d));
    setMotionPref(m);
    applyReducedMotion(resolveMotion(m, systemReducedMotion()));
    window.dispatchEvent(new Event('gamep2p:motion'));
    playUi('toggle');
  };

  // Keyboard/gamepad cursor over the flat row list (SETTINGS_ROWS); the mouse still works.
  const [cursor, setCursor] = useState(0);
  const [col, setCol] = useState<0 | 1>(0);
  const bump: Record<OptionId, (d: -1 | 1) => void> = {
    delay: bumpDelay, sfx: bumpVolume, music: bumpMusic, scale: bumpScale, hitboxes: () => toggleBoxes(), motion: bumpMotion, fullscreen: () => toggleFull(),
  };
  // The handlers close over the current values, so keep the latest ones for the pad poller.
  const latest = useRef({ cursor, col, listening, bump, back });
  latest.current = { cursor, col, listening, bump, back };

  useEffect(() => {
    const nav = (n: NavKey) => {
      const cur = latest.current;
      if (cur.listening) { if (n === 'back') setListening(null); return; }
      const row = SETTINGS_ROWS[cur.cursor]!;
      const edit = settingsEdit(row, n);
      if (edit.kind === 'move') { playUi('move'); setCursor((i) => moveRow(i, edit.dir)); }
      else if (edit.kind === 'column') { playUi('move'); setCol((c) => moveColumn(c, edit.dir)); }
      else if (edit.kind === 'rebind') { playUi('confirm'); setListening({ p: cur.col, a: edit.action }); }
      else if (edit.kind === 'toggle') cur.bump[edit.id](1);
      else if (edit.kind === 'bump') cur.bump[edit.id](edit.delta);
      else { playUi('back'); cur.back(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if (listening) {
        e.preventDefault();
        if (e.code !== 'Escape') {
          const next: [Bindings, Bindings] = [{ ...b[0] }, { ...b[1] }];
          next[listening.p][listening.a] = e.code;
          setB(next);
          saveBindings(next);
        }
        setListening(null);
        return;
      }
      const n = navForKey(e.code);
      if (!n) return;
      e.preventDefault();
      nav(n);
    };
    window.addEventListener('keydown', onKey);
    const stop = pollPads((pads) => {
      const pressed = pads.reduce((a, p) => a | p, 0);
      if (pressed & NAV.up) nav('up');
      if (pressed & NAV.down) nav('down');
      if (pressed & NAV.left) nav('left');
      if (pressed & NAV.right) nav('right');
      if (pressed & NAV.ok) nav('ok');
      if (pressed & NAV.back) nav('back');
    });
    return () => { window.removeEventListener('keydown', onKey); stop(); };
  }, [listening, b, back]);

  /** Index of an option row in SETTINGS_ROWS, for the focus ring. */
  const rowOf = (id: OptionId) => SETTINGS_ROWS.findIndex((r) => r.kind === 'option' && r.id === id);
  const focus = (on: boolean) => (on ? ' settings-focus' : '');
  // The screen is taller than the viewport, so keep the focused row on screen when the cursor moves.
  useEffect(() => {
    document.querySelector(`[data-row="${cursor}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [cursor]);

  return (
    <div className="title-bg relative h-full w-full overflow-y-auto px-[8vw] pt-[5vh] pb-[10vh]">
      <div className="scanlines absolute inset-0 opacity-70" />
      <div className="relative z-10">
        <div className="display text-7xl leading-none">Controls</div>
        <div className="mt-2 text-xs uppercase tracking-[0.3em] text-mist" data-testid="settings-hint" data-cursor={cursor} data-col={col}>{listening ? `Press a key for P${listening.p + 1} ${listening.a}` : 'W/S or arrows move · A/D switch player or change a value · Enter edits · Esc to go back'}</div>
        <div className="mt-6 grid grid-cols-2 gap-16">
          {([0, 1] as const).map((p) => (
            <div key={p}>
              <div className={`display text-3xl ${p === 0 ? 'text-p1' : 'text-p2'}`}>Player {p + 1}</div>
              <table className="mt-3 w-full text-sm">
                <tbody>
                  {ACTIONS.map((a, i) => (
                    <tr key={a} {...(p === 0 ? { 'data-row': i } : {})} className={`border-t border-white/10${focus(cursor === i && col === p)}`}>
                      <td className="py-1.5 uppercase tracking-widest text-mist">{a}</td>
                      <td className="py-1.5 text-right">
                        <button onClick={() => { setCursor(i); setCol(p); setListening({ p, a }); }} className={`cursor-pointer ${listening?.p === p && listening.a === a ? 'animate-pulse' : ''}`}>
                          <kbd className={listening?.p === p && listening.a === a ? 'border-gold text-gold' : ''}>{keyLabel(b[p][a])}</kbd>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
        <div className={`mt-6 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('delay'))}`} data-row={rowOf('delay')}>
          <div>
            <div className="display text-3xl text-gold">Online</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Input delay · frames of lag traded for fewer rollbacks · host's value is used</div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button aria-label="Decrease input delay" onClick={() => bumpDelay(-1)} disabled={delay <= INPUT_DELAY_MIN} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>-</kbd></button>
            <div className="display w-16 text-center text-4xl tabular-nums" data-testid="input-delay">{delay}</div>
            <button aria-label="Increase input delay" onClick={() => bumpDelay(1)} disabled={delay >= INPUT_DELAY_MAX} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>+</kbd></button>
          </div>
        </div>
        <div className={`mt-4 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('sfx'))}`} data-row={rowOf('sfx')}>
          <div>
            <div className="display text-3xl text-gold">Audio</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Sound effects volume · 0 mutes · menus update now, fights on the next match</div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button aria-label="Decrease volume" onClick={() => bumpVolume(-1)} disabled={volume <= SFX_VOLUME_MIN} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>-</kbd></button>
            <div className="display w-16 text-center text-4xl tabular-nums" data-testid="sfx-volume">{volume}</div>
            <button aria-label="Increase volume" onClick={() => bumpVolume(1)} disabled={volume >= SFX_VOLUME_MAX} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>+</kbd></button>
          </div>
        </div>
        <div className={`mt-4 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('music'))}`} data-row={rowOf('music')}>
          <div>
            <div className="display text-3xl text-gold">Music</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Background music volume · 0 mutes · applies immediately</div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button aria-label="Decrease music volume" onClick={() => bumpMusic(-1)} disabled={musicVol <= MUSIC_VOLUME_MIN} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>-</kbd></button>
            <div className="display w-16 text-center text-4xl tabular-nums" data-testid="music-volume">{musicVol}</div>
            <button aria-label="Increase music volume" onClick={() => bumpMusic(1)} disabled={musicVol >= MUSIC_VOLUME_MAX} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>+</kbd></button>
          </div>
        </div>
        <div className={`mt-4 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('hitboxes'))}`} data-row={rowOf('hitboxes')}>
          <div>
            <div className="display text-3xl text-gold">Display</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Show hitboxes in every mode · F1 toggles during a fight · training always shows them</div>
          </div>
          <button aria-label="Toggle hitboxes" aria-pressed={boxes} data-testid="show-hitboxes" onClick={toggleBoxes} className="ml-auto cursor-pointer">
            <kbd className={boxes ? 'border-gold text-gold' : ''}>{boxes ? 'ON' : 'OFF'}</kbd>
          </button>
        </div>
        <div className={`mt-4 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('scale'))}`} data-row={rowOf('scale')}>
          <div>
            <div className="display text-3xl text-gold">Resolution</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Render scale of the 1280x720 arena · lower it on weak GPUs · Auto follows the display's pixel ratio · applies to the next fight</div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button aria-label="Decrease render scale" onClick={() => bumpScale(-1)} disabled={scaleIdx <= 0} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>-</kbd></button>
            <div className="display w-24 text-center text-4xl tabular-nums" data-testid="render-scale" data-scale={scale}>{renderScaleLabel(scale)}</div>
            <button aria-label="Increase render scale" onClick={() => bumpScale(1)} disabled={scaleIdx >= RENDER_SCALES.length - 1} className="cursor-pointer disabled:cursor-default disabled:opacity-30"><kbd>+</kbd></button>
          </div>
        </div>
        <div className={`mt-4 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('motion'))}`} data-row={rowOf('motion')}>
          <div>
            <div className="display text-3xl text-gold">Motion</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Screen shake, impact flash and transitions · Reduced only calms the camera · Auto follows your system</div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button aria-label="Previous motion setting" onClick={() => bumpMotion(-1)} className="cursor-pointer"><kbd>-</kbd></button>
            <div className="display w-48 text-center text-3xl" data-testid="motion-pref" data-motion-pref={motionPref}>{motionLabel(motionPref, systemReducedMotion())}</div>
            <button aria-label="Next motion setting" onClick={() => bumpMotion(1)} className="cursor-pointer"><kbd>+</kbd></button>
          </div>
        </div>
        <div className={`mt-4 flex items-center gap-8 border-t border-white/10 pt-5${focus(cursor === rowOf('fullscreen'))}`} data-row={rowOf('fullscreen')}>
          <div>
            <div className="display text-3xl text-gold">Fullscreen</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Fill the screen with the arena · F3 toggles during a fight · Esc leaves it</div>
          </div>
          <button aria-label="Toggle fullscreen" aria-pressed={full} data-testid="fullscreen-pref" data-fullscreen={full ? '1' : '0'} onClick={toggleFull} disabled={!fullscreenSupported(document)} className="ml-auto cursor-pointer disabled:cursor-default disabled:opacity-30">
            <kbd className={full ? 'border-gold text-gold' : ''}>{fullscreenLabel(full)}</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
