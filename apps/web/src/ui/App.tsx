import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Title } from './Title.js';
import { Loading } from './Loading.js';
import { CharacterSelect } from './CharacterSelect.js';
import { Fight } from './Fight.js';
import { Results } from './Results.js';
import type { MatchTally } from './matchStats.js';
import { OnlineResults } from './OnlineResults.js';
import { Settings } from './Settings.js';
import type { CharacterId } from '../match.js';
import { Lobby, type OnlineStart } from './Lobby.js';
import { roomFromHash } from '../net/signaling.js';
import type { Replay } from '@gamep2p/netcode';
import { downloadReplay } from '../replay.js';
import { clampStage } from '../render/stages.js';
import type { CpuDifficulty } from '../worker/cpu.js';
import { playScreenMusic } from '../audio/music.js';
import { applyReducedMotion, resolveMotion, screenTransition, systemReducedMotion } from './motion.js';
import { loadFullscreen, loadMotion, saveArcadeBest } from '../prefs.js';
import { applyFullscreenFlag, isFullscreen, setFullscreen } from './fullscreen.js';
import { advanceArcade, arcadeBout, arcadeCleared, arcadeLabel, ARCADE_BOUTS, type ArcadeRun } from './arcade.js';

export type Screen =
  | { name: 'loading' }
  | { name: 'title' }
  | { name: 'select'; training: boolean; /** Versus CPU: P2 is driven by the AI at this difficulty. */ cpu?: CpuDifficulty | undefined; /** Arcade: P1 alone picks, the ladder supplies every opponent. */ arcade?: boolean | undefined }
  | { name: 'fight'; p1: CharacterId; p2: CharacterId; seed: number; stage: number; training: boolean; cpu?: CpuDifficulty | undefined; arcade?: ArcadeRun | undefined }
  | { name: 'results'; winner: number; p1: CharacterId; p2: CharacterId; seed: number; stage: number; training: boolean; cpu?: CpuDifficulty | undefined; arcade?: ArcadeRun | undefined; replay: Replay | null; tally: MatchTally | null }
  | { name: 'lobby' }
  | { name: 'online-fight'; start: OnlineStart }
  | { name: 'online-results'; winner: number; start: OnlineStart; reason: string | null; replay: Replay | null; tally: MatchTally | null }
  | { name: 'settings' }
  | { name: 'replay'; replay: Replay; p1: CharacterId; p2: CharacterId }
  | { name: 'replay-results'; winner: number; p1: CharacterId; p2: CharacterId; reason: string | null; tally: MatchTally | null };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'loading' });
  // Invite links skip the Title and land straight in the lobby once the boot checks pass.
  const afterBoot = useCallback(() => setScreen(roomFromHash(location.hash) ? { name: 'lobby' } : { name: 'title' }), []);
  // One music track per kind of screen. The player is created here but stays silent until the
  // browser lets its AudioContext resume, i.e. until the first key or click.
  useEffect(() => { playScreenMusic(screen.name); }, [screen.name]);
  // Motion preference: applied here once, then kept in sync with the OS switch while the app runs.
  // Settings writes it too, so a change is live without a reload.
  const [reduced, setReduced] = useState(() => applyReducedMotion(resolveMotion(loadMotion(), systemReducedMotion())));
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(applyReducedMotion(resolveMotion(loadMotion(), mq.matches)));
    mq.addEventListener('change', sync);
    window.addEventListener('gamep2p:motion', sync);
    return () => { mq.removeEventListener('change', sync); window.removeEventListener('gamep2p:motion', sync); };
  }, []);
  // Fullscreen preference. A reload always lands outside fullscreen and the browser only grants it
  // from a user gesture, so the wish is re-applied on the first key or click and then dropped.
  useEffect(() => {
    applyFullscreenFlag(isFullscreen(document), document);
    const sync = () => applyFullscreenFlag(isFullscreen(document), document);
    document.addEventListener('fullscreenchange', sync);
    const restore = () => {
      window.removeEventListener('keydown', restore);
      window.removeEventListener('pointerdown', restore);
      if (loadFullscreen() && !isFullscreen(document)) void setFullscreen(true, document).then(sync);
    };
    if (loadFullscreen()) {
      window.addEventListener('keydown', restore);
      window.addEventListener('pointerdown', restore);
    }
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      window.removeEventListener('keydown', restore);
      window.removeEventListener('pointerdown', restore);
    };
  }, []);
  // Arcade: every bout is an ordinary versus-CPU match built from the ladder, so the run state
  // is just { player, bout } handed forward through the fight and results screens.
  const startBout = useCallback((run: ArcadeRun) => {
    const b = arcadeBout(run);
    setScreen({ name: 'fight', p1: run.player, p2: b.opponent, seed: (Math.random() * 0xffffffff) >>> 0, stage: b.stage, training: false, cpu: b.difficulty, arcade: run });
  }, []);
  // A finished arcade bout records the run's reach before the results screen offers its next step.
  useEffect(() => {
    if (screen.name === 'results' && screen.arcade) saveArcadeBest(arcadeCleared(screen.arcade, screen.winner));
  }, [screen]);
  const trans = screenTransition(reduced);
  return (
    <div className="atmosphere relative h-full w-full">
      <AnimatePresence mode="wait">
        <motion.div
          key={screen.name}
          className="absolute inset-0"
          initial={{ opacity: 0, scale: trans.scaleIn }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: trans.scaleOut }}
          transition={{ duration: trans.duration, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {screen.name === 'loading' && <Loading done={afterBoot} />}
          {screen.name === 'title' && <Title go={setScreen} />}
          {screen.name === 'select' && <CharacterSelect training={screen.training} cpu={screen.cpu} arcade={screen.arcade} go={setScreen} back={() => setScreen({ name: 'title' })} />}
          {screen.name === 'lobby' && <Lobby go={setScreen} back={() => setScreen({ name: 'title' })} initialRoom={roomFromHash(location.hash)} />}
          {screen.name === 'online-fight' && (
            <Fight
              p1={screen.start.p1} p2={screen.start.p2} seed={screen.start.seed} stage={screen.start.stage} training={false} online={screen.start}
              onEnd={(winner, replay, reason, tally) => setScreen({ name: 'online-results', winner, start: screen.start, reason: reason ?? null, replay, tally: tally ?? null })}
              onQuit={() => { screen.start.link.close(); history.replaceState(null, '', location.pathname); setScreen({ name: 'title' }); }}
            />
          )}
          {screen.name === 'online-results' && (
            <OnlineResults
              winner={screen.winner} start={screen.start} reason={screen.reason} tally={screen.tally}
              download={screen.replay ? () => downloadReplay(screen.replay!) : null}
              rematch={(seed, inputDelay) => setScreen({ name: 'online-fight', start: { ...screen.start, seed, inputDelay } })}
              back={() => { screen.start.link.close(); history.replaceState(null, '', location.pathname); setScreen({ name: 'title' }); }}
            />
          )}
          {screen.name === 'settings' && <Settings back={() => setScreen({ name: 'title' })} />}
          {screen.name === 'replay' && (
            <Fight
              p1={screen.p1} p2={screen.p2} seed={screen.replay.seed} stage={clampStage(screen.replay.stage)} training={false} replay={screen.replay}
              onEnd={(winner, _replay, reason, tally) => setScreen({ name: 'replay-results', winner, p1: screen.p1, p2: screen.p2, reason: reason ?? 'replay', tally: tally ?? null })}
              onQuit={() => setScreen({ name: 'title' })}
            />
          )}
          {screen.name === 'replay-results' && (
            <Results winner={screen.winner} p1={screen.p1} p2={screen.p2} rematch={null} reason={screen.reason} tally={screen.tally} back={() => setScreen({ name: 'title' })} />
          )}
          {screen.name === 'fight' && (
            <Fight
              p1={screen.p1} p2={screen.p2} seed={screen.seed} stage={screen.stage} training={screen.training} cpu={screen.cpu}
              banner={screen.arcade ? arcadeLabel(screen.arcade) : null}
              onEnd={(winner, replay, _reason, tally) => setScreen({ name: 'results', winner, p1: screen.p1, p2: screen.p2, seed: screen.seed, stage: screen.stage, training: screen.training, cpu: screen.cpu, arcade: screen.arcade, replay, tally: tally ?? null })}
              onQuit={() => setScreen({ name: 'title' })}
            />
          )}
          {screen.name === 'results' && (
            <Results
              winner={screen.winner} p1={screen.p1} p2={screen.p2} tally={screen.tally}
              download={screen.replay ? () => downloadReplay(screen.replay!) : null}
              rematch={screen.arcade ? arcadeNext(screen.arcade, screen.winner, startBout) : () => setScreen({ name: 'fight', p1: screen.p1, p2: screen.p2, seed: (Math.random() * 0xffffffff) >>> 0, stage: screen.stage, training: screen.training, cpu: screen.cpu })}
              rematchLabel={screen.arcade ? (screen.winner === 0 ? 'Next fight' : 'Try again') : 'Rematch'}
              status={screen.arcade ? arcadeStatus(screen.arcade, screen.winner) : null}
              back={() => setScreen({ name: 'title' })}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Results action for an arcade bout: the next fight after a win, a retry after a loss, none on a clear. */
function arcadeNext(run: ArcadeRun, winner: number, start: (r: ArcadeRun) => void): (() => void) | null {
  if (winner !== 0) return () => start(run);
  const next = advanceArcade(run);
  return next ? () => start(next) : null;
}

/** Line under the results menu: how far this run got. */
function arcadeStatus(run: ArcadeRun, winner: number): string {
  const cleared = arcadeCleared(run, winner);
  if (cleared >= ARCADE_BOUTS) return `Arcade clear - all ${ARCADE_BOUTS} fights won`;
  return winner === 0 ? `${arcadeLabel(run)} won` : `Run over - ${cleared} / ${ARCADE_BOUTS} cleared`;
}
