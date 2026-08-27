import { useEffect, useState } from 'react';
import { INPUT_DELAY_MAX, INPUT_DELAY_MIN, MUSIC_VOLUME_MAX, MUSIC_VOLUME_MIN, RENDER_SCALES, SFX_VOLUME_MAX, SFX_VOLUME_MIN, loadInputDelay, loadMusicVolume, loadRenderScale, loadSfxVolume, loadShowHitboxes, renderScaleLabel, saveInputDelay, saveMusicVolume, saveRenderScale, saveSfxVolume, saveShowHitboxes, type RenderScale } from '../prefs.js';
import { playUi, setUiVolumeStep } from '../audio/ui.js';
import { playScreenMusic, setMusicVolumeStep } from '../audio/music.js';
import { ACTIONS, keyLabel, loadBindings, saveBindings, type Action, type Bindings } from '../input/bindings.js';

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (listening) {
        if (e.code !== 'Escape') {
          const next: [Bindings, Bindings] = [{ ...b[0] }, { ...b[1] }];
          next[listening.p][listening.a] = e.code;
          setB(next);
          saveBindings(next);
        }
        setListening(null);
      } else if (e.code === 'Escape') { playUi('back'); back(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listening, b, back]);

  return (
    <div className="title-bg relative h-full w-full overflow-y-auto px-[8vw] py-[5vh]">
      <div className="scanlines absolute inset-0 opacity-70" />
      <div className="relative z-10">
        <div className="display text-7xl leading-none">Controls</div>
        <div className="mt-2 text-xs uppercase tracking-[0.3em] text-mist">{listening ? `Press a key for P${listening.p + 1} ${listening.a}` : 'Click a key to rebind · Esc to go back'}</div>
        <div className="mt-6 grid grid-cols-2 gap-16">
          {([0, 1] as const).map((p) => (
            <div key={p}>
              <div className={`display text-3xl ${p === 0 ? 'text-p1' : 'text-p2'}`}>Player {p + 1}</div>
              <table className="mt-3 w-full text-sm">
                <tbody>
                  {ACTIONS.map((a) => (
                    <tr key={a} className="border-t border-white/10">
                      <td className="py-1.5 uppercase tracking-widest text-mist">{a}</td>
                      <td className="py-1.5 text-right">
                        <button onClick={() => setListening({ p, a })} className={`cursor-pointer ${listening?.p === p && listening.a === a ? 'animate-pulse' : ''}`}>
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
        <div className="mt-6 flex items-center gap-8 border-t border-white/10 pt-5">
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
        <div className="mt-4 flex items-center gap-8 border-t border-white/10 pt-5">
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
        <div className="mt-4 flex items-center gap-8 border-t border-white/10 pt-5">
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
        <div className="mt-4 flex items-center gap-8 border-t border-white/10 pt-5">
          <div>
            <div className="display text-3xl text-gold">Display</div>
            <div className="text-xs uppercase tracking-[0.3em] text-mist">Show hitboxes in every mode · F1 toggles during a fight · training always shows them</div>
          </div>
          <button aria-label="Toggle hitboxes" aria-pressed={boxes} data-testid="show-hitboxes" onClick={toggleBoxes} className="ml-auto cursor-pointer">
            <kbd className={boxes ? 'border-gold text-gold' : ''}>{boxes ? 'ON' : 'OFF'}</kbd>
          </button>
        </div>
        <div className="mt-4 flex items-center gap-8 border-t border-white/10 pt-5">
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
      </div>
    </div>
  );
}
