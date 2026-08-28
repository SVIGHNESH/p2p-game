import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Arena, VIEW_H, VIEW_W } from '../render/arena.js';
import { hudFrom, LocalMatch, OnlineMatch, ReplayMatch, type CharacterId, type HudState } from '../match.js';
import type { OnlineStart } from './Lobby.js';
import { DUMMY_MODES, type DummyMode, type NetStats } from '../worker/messages.js';
import type { Replay } from '@gamep2p/netcode';
import { stepSpeed } from '../replay.js';
import { loadRenderScale, loadSfxVolume, loadShowHitboxes, resolveRenderScale, saveFullscreen, saveShowHitboxes, sfxGain } from '../prefs.js';
import { Sfx } from '../audio/sfx.js';
import { moveRows, type MoveRow } from './moveList.js';
import { CHARACTERS } from '../match.js';
import { ghostInit, ghostStep, type GhostState } from './ghostHp.js';
import { hudDirty } from './hudDirty.js';
import { statsInit, statsStep, type MatchTally } from './matchStats.js';
import { superState, superThreshold } from './superMeter.js';
import { escapeAction, pauseAction, pauseNavForKey, pauseNavForPad, PAUSE_ITEMS, shouldAutoPause, type PauseItem } from './pause.js';
import { NAV, pollPads } from '../input/padNav.js';
import { playUi } from '../audio/ui.js';
import { applyFullscreenFlag, isFullscreen, setFullscreen } from './fullscreen.js';
import type { CpuDifficulty } from '../worker/cpu.js';
import { IN_DOWN, IN_LEFT, IN_RIGHT, IN_UP, IN_LP, IN_RP, IN_LK, IN_RK, ROUNDS_TO_WIN } from '@gamep2p/sim';

interface Props { p1: CharacterId; p2: CharacterId; seed: number; /** Cosmetic stage index (see render/stages.ts). */ stage: number; training: boolean; /** Versus CPU: the worker drives P2 at this difficulty. */ cpu?: CpuDifficulty | undefined; /** Arcade progress line under the timer, e.g. "Arcade - fight 2 / 3". */ banner?: string | null; online?: OnlineStart; /** Playback of a recorded stream instead of a live match. */ replay?: Replay; onEnd: (winner: number, replay: Replay | null, reason?: string, tally?: MatchTally) => void; onQuit: () => void }

const PHASE_MATCH_END = 3;
/** Shift+Left/Right seek distance during playback (5 s). */
const SEEK_FRAMES = 300;

export function Fight({ p1, p2, seed, stage, training, cpu, banner, online, replay, onEnd, onQuit }: Props) {
  const [stats, setStats] = useState<NetStats | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [paused, setPaused] = useState(false);
  /** Highlighted pause row; the menu is keyboard- and gamepad-navigable like every other screen. */
  const [pauseCursor, setPauseCursor] = useState(0);
  const pauseCursorRef = useRef(0);
  /** Bumped by the pause menu's RESTART row; re-runs the match effect from a clean sim. */
  const [runId, setRunId] = useState(0);
  const [moveList, setMoveList] = useState(false);
  const [bridged, setBridged] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inputs, setInputs] = useState<[number, number]>([0, 0]);
  const [scale, setScale] = useState(1);
  const [dummy, setDummy] = useState<DummyMode>('stand');
  const [advantage, setAdvantage] = useState<number | null>(null);
  const dummyRef = useRef<DummyMode>('stand');
  const ended = useRef(false);
  const forfeitRef = useRef<() => void>(() => {});
  const hudRef = useRef<HudState | null>(null);
  /** Post-match tally folded from every HUD frame (see matchStats.ts). */
  const tally = useRef<MatchTally>(statsInit());
  /** Lagging chip-damage bar values, advanced at frame time (see ghostHp.ts). */
  const ghost = useRef<[GhostState, GhostState]>([ghostInit(1), ghostInit(1)]);
  const [playback, setPlayback] = useState<PlaybackState>({ paused: false, speed: 1 });
  const playbackRef = useRef<PlaybackState>(playback);
  const moveListRef = useRef(false);
  moveListRef.current = moveList;
  /** Set by the effect below so the overlay's buttons drive the same pause path as the Escape key. */
  const pauseRef = useRef<(v: boolean) => void>(() => {});
  /** Set by the effect below so the overlay's rows and the keyboard share one selection path. */
  const chooseRef = useRef<(item: PauseItem) => void>(() => {});

  useEffect(() => {
    const el = host.current!;
    ended.current = false;
    hudRef.current = null;
    tally.current = statsInit();
    ghost.current = [ghostInit(1), ghostInit(1)];
    const arena = new Arena();
    // Rollback-safe SFX: dedupes by (frame,type,player) so re-simulated frames never replay a sound.
    const sfx = new Sfx(sfxGain(loadSfxVolume()));
    el.dataset['sfx'] = String(sfx.volume > 0);
    arena.setStage(stage);
    el.dataset['stage'] = arena.stageId;
    arena.showBoxes = training || loadShowHitboxes();
    el.dataset['boxes'] = String(arena.showBoxes);
    const renderScale = loadRenderScale();
    // The canvas is CSS-scaled to fill the window, so the resolution depends on that fit factor
    // as well as on the device pixel ratio; fit() below re-applies it whenever the window changes.
    const fitScale = () => Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H);
    const resolution = resolveRenderScale(renderScale, undefined, fitScale());
    el.dataset['resolution'] = String(resolution);
    let match: LocalMatch | OnlineMatch | ReplayMatch | null = null;
    let alive = true;
    let endTimer: ReturnType<typeof setTimeout> | null = null;
    // Test hook: how many of the sim's frames actually reached React (see hudDirty.ts).
    let hudUpdates = 0;
    arena.init(el, resolution).then(() => {
      if (!alive) { arena.destroy(); return; }
      // Grab the replay before the worker is terminated on unmount; never block the exit on it.
      const end = (winner: number, reason?: string) => {
        const timeout = new Promise<null>((r) => setTimeout(() => r(null), 500));
        if (replay) { onEnd(winner, null, reason, tally.current); return; }
        Promise.race([match?.replay() ?? null, timeout]).then((replay) => { if (alive) onEnd(winner, replay, reason, tally.current); });
      };
      const handlers = {
        onFrame(state: Int32Array, events: Parameters<Arena['render']>[1]) {
          arena.render(state, events);
          sfx.play(events);
          el.dataset['sfxPlayed'] = String(sfx.played);
          const h = hudFrom(state);
          // Frozen once the match is decided: the sim keeps stepping through the KO hold and past
          // the end of a replay stream, and those frames are not part of the match.
          if (!ended.current) tally.current = statsStep(tally.current, h);
          // Test hook: the sim's own frame counter, so a frozen clock is observable from the DOM.
          el.dataset['frame'] = String(h.frame);
          const now = performance.now();
          const prevGhost: [number, number] = [ghost.current[0].value, ghost.current[1].value];
          ghost.current = [ghostStep(ghost.current[0], h.hp[0], now), ghostStep(ghost.current[1], h.hp[1], now)];
          // Only hand React a new HudState when something drawn actually moved: the sim
          // posts 60 frames a second and the displayed values sit still for most of them.
          if (hudDirty(hudRef.current, h, prevGhost, [ghost.current[0].value, ghost.current[1].value], !!replay)) {
            hudUpdates++;
            el.dataset['hudUpdates'] = String(hudUpdates);
            setHud(h);
          }
          hudRef.current = h;
          if (h.phase === PHASE_MATCH_END && !ended.current) {
            ended.current = true;
            endTimer = setTimeout(() => end(h.matchWinner), 2200);
          }
        },
        onError: setError,
        onPeerLeft() {
          if (!ended.current) { ended.current = true; end(online!.local, 'opponent left'); }
        },
        onForfeit() {
          if (!ended.current) { ended.current = true; end(online!.local, 'opponent forfeited'); }
        },
        onReplayEnd() {
          // Stream ran out before the match ended (mid-match quit or disconnect): show what was decided.
          if (!ended.current) { ended.current = true; endTimer = setTimeout(() => end(hudRef.current?.matchWinner ?? -1, 'replay ended early'), 1200); }
        },
        onAdvantage(frames: number) { setAdvantage(frames); },
        onStats(s: NetStats) {
          setStats(s);
          if (ended.current) return;
          if (s.desynced) { ended.current = true; end(-1, 'desync detected'); }
          else if (s.status === 'forfeit') { ended.current = true; end(online!.local, 'opponent disconnected'); }
        },
      };
      if (replay) {
        match = new ReplayMatch(replay, handlers);
      } else if (online) {
        match = new OnlineMatch(p1, p2, seed, online.inputDelay, online.local, online.link, handlers, stage);
        setBridged(match.bridged);
      } else {
        match = new LocalMatch(p1, p2, seed, handlers, training, stage, cpu);
      }
      arena.setCharacters(match.chars);
      match.start();
      // Online forfeit: tell the peer over the still-open lobby channel and go to Results (rematch stays possible).
      forfeitRef.current = () => {
        if (ended.current || !(match instanceof OnlineMatch)) return;
        ended.current = true;
        match.forfeit();
        end(1 - online!.local, 'you forfeited');
      };
      // Input display for training: mirror what the poller samples.
      if (training) {
        const id = setInterval(() => setInputs((match as LocalMatch).sampleForDisplay()), 33);
        el.dataset['inputTimer'] = String(id);
      }
    });
    const fit = () => {
      const next = fitScale();
      setScale(next);
      const res = resolveRenderScale(renderScale, undefined, next);
      arena.setResolution(res);
      el.dataset['resolution'] = String(res);
    };
    fit();
    window.addEventListener('resize', fit);
    const setPb = (next: PlaybackState) => {
      playbackRef.current = next;
      setPlayback(next);
      (match as ReplayMatch | null)?.control({ paused: next.paused, speed: next.speed });
    };
    const pausedRef = { current: false };
    // The pause menu freezes the offline sim clock in the Worker; cosmetics keep rendering.
    const setPause = (v: boolean) => {
      if (pausedRef.current === v) return;
      pausedRef.current = v;
      setPaused(v);
      if (v) { pauseCursorRef.current = 0; setPauseCursor(0); }
      if (match instanceof LocalMatch) match.setPaused(v);
    };
    pauseRef.current = setPause;
    const choose = (item: PauseItem) => {
      if (item === 'resume') { playUi('back'); return setPause(false); }
      if (item === 'quit') { playUi('back'); return onQuit(); }
      playUi('confirm');
      setPause(false);
      setRunId((n) => n + 1);
    };
    chooseRef.current = choose;
    // Gamepad drives the same rows; the poller only fires while the menu is up.
    const stopPads = pollPads((pads) => {
      if (!pausedRef.current) return;
      const mask = pads.reduce((a, b) => a | b, 0);
      const nav = pauseNavForPad(mask, NAV);
      if (nav) applyNav(nav);
    });
    const applyNav = (nav: 'up' | 'down' | 'ok' | 'back') => {
      const act = pauseAction(nav, pauseCursorRef.current);
      if (act.kind === 'move') { playUi('move'); pauseCursorRef.current = act.cursor; setPauseCursor(act.cursor); return; }
      choose(act.item);
    };
    const onVisibility = () => { if (shouldAutoPause({ online: !!online, replay: !!replay, ended: ended.current }, document.hidden)) setPause(true); };
    document.addEventListener('visibilitychange', onVisibility);
    const onKey = (e: KeyboardEvent) => {
      if (pausedRef.current) {
        const nav = pauseNavForKey(e.code);
        if (nav) { e.preventDefault(); applyNav(nav); return; }
      }
      if (replay && match instanceof ReplayMatch) {
        const pb = playbackRef.current;
        if (e.code === 'Space') { e.preventDefault(); return setPb({ ...pb, paused: !pb.paused }); }
        const frame = hudRef.current?.frame ?? 0;
        const total = replay.inputs.length >> 1;
        if (e.shiftKey && (e.code === 'ArrowRight' || e.code === 'ArrowLeft')) {
          return match.control({ seek: Math.max(0, Math.min(total, frame + (e.code === 'ArrowRight' ? SEEK_FRAMES : -SEEK_FRAMES))) });
        }
        if (e.code === 'Home') return match.control({ seek: 0 });
        if (e.code === 'ArrowRight' || e.code === 'Period') {
          if (!pb.paused) setPb({ ...pb, paused: true });
          return match.control({ step: true });
        }
        if (e.code === 'ArrowLeft' || e.code === 'Comma') {
          if (!pb.paused) setPb({ ...pb, paused: true });
          return match.control({ seek: Math.max(0, frame - 1) });
        }
        if (e.code === 'BracketLeft') return setPb({ ...pb, speed: stepSpeed(pb.speed, -1) });
        if (e.code === 'BracketRight') return setPb({ ...pb, speed: stepSpeed(pb.speed, 1) });
      }
      if (e.code === 'F1') {
        e.preventDefault();
        arena.showBoxes = !arena.showBoxes;
        el.dataset['boxes'] = String(arena.showBoxes);
        if (!training) saveShowHitboxes(arena.showBoxes);
        return;
      }
      // F3 sits next to the F1/F2 fight toggles; the keypress is the gesture the browser requires.
      if (e.code === 'F3') {
        e.preventDefault();
        void setFullscreen(!isFullscreen(document), document).then((now) => { saveFullscreen(now); applyFullscreenFlag(now, document); });
        return;
      }
      if (e.code === 'F2') {
        e.preventDefault();
        setMoveList((v) => !v);
        return;
      }
      if (e.code === 'Escape') {
        const act = escapeAction({ online: !!online, replay: !!replay, ended: ended.current, moveList: moveListRef.current, paused: pausedRef.current });
        if (act === 'close-move-list') { setMoveList(false); return; }
        if (act === 'toggle-pause') { setPause(!pausedRef.current); return; }
      }
      if (training && e.code === 'Tab' && match instanceof LocalMatch) {
        e.preventDefault();
        const next = DUMMY_MODES[(DUMMY_MODES.indexOf(dummyRef.current) + 1) % DUMMY_MODES.length]!;
        dummyRef.current = next;
        setDummy(next);
        return match.setDummy(next);
      }
      if (e.code !== 'Escape') return;
      if (!online) return onQuit();
      setConfirmQuit((c) => !c);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      alive = false;
      window.removeEventListener('resize', fit);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
      stopPads();
      if (endTimer) clearTimeout(endTimer);
      if (el.dataset['inputTimer']) clearInterval(Number(el.dataset['inputTimer']));
      match?.stop();
      sfx.destroy();
      if (match) arena.destroy();
    };
  }, [p1, p2, seed, stage, training, cpu, online, replay, onEnd, onQuit, runId]);

  return (
    <div className="flex h-full w-full items-center justify-center bg-black">
      <div className="relative" style={{ width: VIEW_W, height: VIEW_H, transform: `scale(${scale})`, transformOrigin: 'center' }}>
        <div ref={host} data-testid="arena" data-p1={p1} data-p2={p2} className="absolute inset-0" />
        {hud && <Hud hud={hud} ghost={[ghost.current[0].value, ghost.current[1].value]} p1={p1} p2={p2} cpu={cpu} banner={banner ?? null} />}
        {training && <InputDisplay inputs={inputs} />}
        {training && <TrainingBadge dummy={dummy} advantage={advantage} />}
        {online && stats && <NetBadge stats={stats} local={online.local} bridged={bridged} />}
        {replay && hud && <ReplayBadge frame={hud.frame} total={replay.inputs.length >> 1} playback={playback} />}
        {moveList && <MoveListOverlay p1={p1} p2={p2} />}
        {confirmQuit && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70">
            <div className="border-2 border-gold bg-ink-2 px-10 py-8 text-center">
              <div className="display text-5xl text-white">FORFEIT?</div>
              <div className="mt-1 text-xs uppercase tracking-widest text-mist">Your opponent wins the match</div>
              <div className="mt-6 flex justify-center gap-4">
                <button onClick={() => { setConfirmQuit(false); forfeitRef.current(); }} className="display border border-p1 px-6 py-1 text-2xl text-p1 hover:bg-p1 hover:text-white">FORFEIT</button>
                <button onClick={() => setConfirmQuit(false)} className="display border border-white/30 px-6 py-1 text-2xl text-white hover:border-gold hover:text-gold">STAY</button>
              </div>
            </div>
          </div>
        )}
        {paused && (
          <div data-testid="pause-menu" data-cursor={pauseCursor} className="absolute inset-0 flex items-center justify-center bg-black/70">
            <div className="border-2 border-gold bg-ink-2 px-12 py-8 text-center">
              <div className="display text-5xl text-white">PAUSED</div>
              <div className="mt-1 text-xs uppercase tracking-widest text-mist">The match clock is stopped</div>
              <div className="mt-6 flex flex-col items-stretch gap-2">
                {PAUSE_ITEMS.map((item, i) => (
                  <button
                    key={item}
                    data-testid={`pause-${item}`}
                    data-focused={i === pauseCursor}
                    onMouseEnter={() => { pauseCursorRef.current = i; setPauseCursor(i); }}
                    onClick={() => chooseRef.current(item)}
                    className={`display border px-10 py-1 text-2xl uppercase transition-colors ${i === pauseCursor ? 'border-gold bg-gold text-ink' : 'border-white/30 text-white hover:border-gold hover:text-gold'}`}
                  >{item === 'restart' ? 'Restart' : item}</button>
                ))}
              </div>
              <div className="mt-4 text-[10px] uppercase tracking-widest text-mist/60"><kbd>W</kbd>/<kbd>S</kbd> move <kbd>Enter</kbd> select <kbd>Esc</kbd> resume</div>
            </div>
          </div>
        )}
        {error && <div className="absolute inset-x-0 top-1/2 bg-p1/90 p-4 text-center font-mono text-sm">{error}</div>}
        <div className="absolute bottom-3 right-4 text-[10px] uppercase tracking-widest text-mist/60">{training && <><kbd>Tab</kbd> dummy </>}{replay && <><kbd>Space</kbd> pause <kbd>←</kbd> <kbd>→</kbd> step <kbd>Shift</kbd>+<kbd>←</kbd> <kbd>→</kbd> 5s <kbd>Home</kbd> restart <kbd>[</kbd> <kbd>]</kbd> speed </>}<kbd>F1</kbd> boxes <kbd>F2</kbd> moves <kbd>Esc</kbd> {online ? 'forfeit' : replay ? 'stop' : 'pause'}</div>
      </div>
    </div>
  );
}

function Hud({ hud, ghost, p1, p2, cpu, banner }: { hud: HudState; ghost: [number, number]; p1: string; p2: string; /** Versus CPU difficulty, tagged on the P2 plate. */ cpu?: CpuDifficulty | undefined; /** Arcade progress line under the round counter. */ banner?: string | null }) {
  const low = hud.timer <= 10;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 select-none px-8 pt-6">
      <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-6">
        <Health side={0} value={hud.hp[0]} ghost={ghost[0]} wins={hud.wins[0]} name={p1} combo={hud.combo[0]} superAt={superThreshold(CHARACTERS[p1])} />
        <motion.div key={hud.timer} className={`display w-28 text-center text-[64px] leading-none ${low ? 'text-p1' : 'text-gold'}`}
          initial={low ? { scale: 1.25 } : false} animate={{ scale: 1 }} transition={{ duration: 0.2 }}>
          {hud.timer.toString().padStart(2, '0')}
        </motion.div>
        <Health side={1} value={hud.hp[1]} ghost={ghost[1]} wins={hud.wins[1]} name={p2} tag={cpu ? `CPU ${cpu}` : null} combo={hud.combo[1]} superAt={superThreshold(CHARACTERS[p2])} />
      </div>
      <div className="mt-1 text-center text-[11px] uppercase tracking-[0.3em] text-mist">Round {hud.round + 1}</div>
      {banner && <div data-testid="arcade-banner" className="mt-0.5 text-center font-ui text-[10px] uppercase tracking-[0.35em] text-gold/85">{banner}</div>}
    </div>
  );
}

function Health({ side, value, ghost, wins, name, tag = null, combo, superAt }: { side: 0 | 1; value: number; ghost: number; wins: number; name: string; /** Extra label next to the name, e.g. the CPU difficulty in versus CPU. */ tag?: string | null; combo: number; /** HP fraction at or below which this fighter's super unlocks, null if it has none. */ superAt: number | null }) {
  const flip = side === 1;
  const color = side === 0 ? 'bg-p1' : 'bg-p2';
  const sup = superState(value, superAt);
  return (
    <div className={flip ? 'text-right' : ''}>
      <div className={`hp-track ${flip ? 'flip' : ''}`}>
        <div className="hp-ghost" data-ghost={ghost} style={{ transform: `scaleX(${ghost})` }} />
        <div className={`hp-fill ${color}`} data-hp={value} style={{ transform: `scaleX(${value})` }} />
        {superAt !== null && <div className="hp-notch" style={flip ? { right: `${superAt * 100}%` } : { left: `${superAt * 100}%` }} />}
      </div>
      <div className={`mt-1 flex h-4 ${flip ? 'justify-end' : ''}`}>
        <AnimatePresence>
          {sup === 'ready' && (
            <motion.div
              data-testid={`super-ready-p${side + 1}`}
              initial={{ opacity: 0, scale: 1.4, filter: 'blur(4px)' }}
              animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
              className="super-ready display text-sm uppercase leading-none tracking-[0.35em] text-gold"
            >
              Super Ready
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className={`mt-1 flex items-center gap-3 ${flip ? 'flex-row-reverse' : ''}`}>
        <div className="display text-2xl uppercase leading-none text-white">{name}</div>
        {tag && <div data-testid="cpu-tag" className="font-ui text-[10px] uppercase tracking-[0.3em] text-gold">{tag}</div>}
        <div className="flex gap-2">
          {Array.from({ length: ROUNDS_TO_WIN }, (_, i) => <div key={i} className={`pip ${i < wins ? 'on' : ''}`} />)}
        </div>
      </div>
      {combo >= 2 && (
        <motion.div key={combo} initial={{ scale: 1.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
          className={`display mt-6 text-5xl leading-none text-gold ${flip ? '' : ''}`}>
          {combo} <span className="text-2xl text-white/80">HITS</span>
        </motion.div>
      )}
    </div>
  );
}

const BITS: [number, string][] = [[IN_UP, '↑'], [IN_DOWN, '↓'], [IN_LEFT, '←'], [IN_RIGHT, '→'], [IN_LP, 'LP'], [IN_RP, 'RP'], [IN_LK, 'LK'], [IN_RK, 'RK']];

function InputDisplay({ inputs }: { inputs: [number, number] }) {
  return (
    <div className="pointer-events-none absolute inset-x-8 bottom-10 flex justify-between">
      {inputs.map((m, p) => (
        <div key={p} className="flex gap-1">
          {BITS.map(([bit, label]) => (
            <div key={label} className={`display flex h-8 min-w-8 items-center justify-center px-1 text-sm border ${m & bit ? (p === 0 ? 'border-p1 bg-p1 text-white' : 'border-p2 bg-p2 text-white') : 'border-white/15 text-white/30'}`}>{label}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

function NetBadge({ stats, local, bridged }: { stats: NetStats; local: 0 | 1; bridged: boolean }) {
  const bad = stats.status !== 'ok' || stats.stall === 'waiting';
  return (
    <div data-testid="net-badge" data-bridged={bridged ? 'true' : 'false'} className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-3 font-mono text-[11px] uppercase tracking-widest">
      <span className={local === 0 ? 'text-p1' : 'text-p2'}>You P{local + 1}</span>
      <span className={stats.rtt > 120 ? 'text-p1' : 'text-mist'}>{stats.rtt} ms</span>
      <span className="text-mist">rb {stats.rollbacks}</span>
      {bridged && <span className="text-mist/60">bridged</span>}
      {bad && <span className="animate-pulse text-p1">{stats.status === 'ok' ? 'waiting for opponent' : 'connection lost'}</span>}
    </div>
  );
}

function TrainingBadge({ dummy, advantage }: { dummy: DummyMode; advantage: number | null }) {
  return (
    <div data-testid="training-badge" data-dummy={dummy} data-advantage={advantage ?? 'none'} className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-3 font-mono text-[11px] uppercase tracking-widest">
      <span className="text-gold">Training</span>
      <span className="text-mist">dummy</span>
      <span className="text-white">{dummy.replace('-', ' ')}</span>
      <span className="text-mist">adv</span>
      <span className={advantage === null ? 'text-mist/60' : advantage > 0 ? 'text-gold' : advantage < 0 ? 'text-p1' : 'text-white'}>
        {advantage === null ? '--' : advantage > 0 ? `+${advantage}` : String(advantage)}
      </span>
    </div>
  );
}

interface PlaybackState { paused: boolean; speed: number }

function ReplayBadge({ frame, total, playback }: { frame: number; total: number; playback: PlaybackState }) {
  const pct = total > 0 ? Math.min(1, frame / total) : 0;
  return (
    <div data-testid="replay-badge" data-paused={playback.paused} data-speed={playback.speed} className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-3 font-mono text-[11px] uppercase tracking-widest">
      <span className={playback.paused ? 'text-white' : 'animate-pulse text-gold'}>{playback.paused ? 'Paused' : 'Replay'}</span>
      {playback.speed !== 1 && <span className="text-gold">{playback.speed}x</span>}
      <div className="h-1 w-32 bg-white/15"><div className="h-full bg-gold" style={{ transform: `scaleX(${pct})`, transformOrigin: 'left' }} /></div>
      <span className="text-mist">{frame} / {total}</span>
    </div>
  );
}

const KIND_CLASS: Record<MoveRow['kind'], string> = { normal: 'text-white', special: 'text-gold', super: 'text-p1', throw: 'text-mist' };

/** F2 command list for both fighters, read straight from the character JSON (see ui/moveList.ts). */
function MoveListOverlay({ p1, p2 }: { p1: CharacterId; p2: CharacterId }) {
  return (
    <div data-testid="move-list" className="absolute inset-0 flex items-center justify-center bg-black/80 select-none">
      <div className="grid w-[1120px] grid-cols-2 gap-8">
        {[p1, p2].map((id, side) => (
          <div key={side} data-testid={`move-list-p${side + 1}`} className={`border-2 ${side === 0 ? 'border-p1' : 'border-p2'} bg-ink-2 px-6 py-4`}>
            <div className={`display text-3xl uppercase leading-none ${side === 0 ? 'text-p1' : 'text-p2'}`}>P{side + 1} · {id}</div>
            <table className="mt-3 w-full font-mono text-[11px] uppercase tracking-wider">
              <thead><tr className="text-mist/70"><th className="text-left font-normal">Move</th><th className="text-left font-normal">Input</th><th className="text-right font-normal">Dmg</th><th className="text-right font-normal">Start</th><th className="text-left font-normal pl-3">Hits</th><th className="text-left font-normal pl-3">Note</th></tr></thead>
              <tbody>
                {moveRows(CHARACTERS[id]).map((r) => (
                  <tr key={r.name} data-kind={r.kind} className="border-t border-white/10">
                    <td className={`py-[3px] ${KIND_CLASS[r.kind]}`}>{r.name}</td>
                    <td className="text-white/90 tracking-[0.15em]">{r.input}</td>
                    <td className="text-right text-white/80">{r.damage}</td>
                    <td className="text-right text-white/60">{r.startup}f</td>
                    <td className="pl-3 text-white/60">{r.level}</td>
                    <td className="pl-3 text-mist">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="absolute bottom-3 left-4 text-[10px] uppercase tracking-widest text-mist/60"><span className="text-gold">gold</span> special · <span className="text-p1">red</span> super · <kbd>F2</kbd> / <kbd>Esc</kbd> close</div>
    </div>
  );
}
