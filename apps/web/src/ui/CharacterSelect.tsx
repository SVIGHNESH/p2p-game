import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Screen } from './App.js';
import { playUi } from '../audio/ui.js';
import { CHARACTER_IDS, type CharacterId } from '../match.js';
import { FIGHTERS } from './fighters.js';
import { loadStage } from '../prefs.js';
import { STAGE_COUNT } from '../render/stages.js';
import { NAV, pollPads } from '../input/padNav.js';
import type { CpuDifficulty } from '../worker/cpu.js';
import { arcadeLadder } from './arcade.js';

/** Frames the VS reveal stays up before the fight mounts. */
export const REVEAL_MS = 1400;

const P1_LEFT = ['KeyA'], P1_RIGHT = ['KeyD'], P1_OK = ['KeyU', 'KeyJ', 'Enter', 'Space'], P1_BACK = ['KeyI', 'KeyK'];
const P2_LEFT = ['ArrowLeft'], P2_RIGHT = ['ArrowRight'], P2_OK = ['Numpad4', 'Numpad5', 'NumpadEnter'], P2_BACK = ['Numpad1', 'Numpad2'];

/**
 * Character select: one shared grid, two cursors moving at once, each side locks in on its own attack keys.
 * In training the P1 keys drive the dummy's cursor once P1 has locked in.
 */
export function CharacterSelect({ training, cpu, arcade, go, back }: { training: boolean; cpu?: CpuDifficulty | undefined; arcade?: boolean | undefined; go: (s: Screen) => void; back: () => void }) {
  // Single-player modes (training, versus CPU): P1's controls also pick P2 once P1 has locked in.
  // Arcade picks only P1 - the ladder supplies the opponent - so P2's side is a preview.
  const solo = !arcade && (training || cpu !== undefined);
  const [cursor, setCursor] = useState<[number, number]>([0, 1]);
  const [ready, setReady] = useState<[boolean, boolean]>([false, false]);
  const st = useRef({ cursor, ready });
  st.current = { cursor, ready };
  const both = ready[0] && (arcade === true || ready[1]);
  // In arcade the P2 panel previews the first rung of the ladder for whoever P1 is hovering.
  const p2Index = arcade ? CHARACTER_IDS.indexOf(arcadeLadder(CHARACTER_IDS[cursor[0]]!)[0]!.opponent) : cursor[1];

  useEffect(() => {
    const move = (p: 0 | 1, d: number) => {
      if (st.current.ready[p]) return;
      playUi('move');
      setCursor((c) => {
        const n = [...c] as [number, number];
        n[p] = (c[p] + d + CHARACTER_IDS.length) % CHARACTER_IDS.length;
        return n;
      });
    };
    const lock = (p: 0 | 1, v: boolean) => {
      if (st.current.ready[p] !== v) playUi(v ? 'lock' : 'back');
      setReady((r) => { const n = [...r] as [boolean, boolean]; n[p] = v; return n; });
    };
    // Training: after P1 locks in, the same keys/pad pick the dummy.
    const p1Target = (): 0 | 1 => (solo && st.current.ready[0] ? 1 : 0);
    const escape = () => {
      const { ready } = st.current;
      if (ready[1] && (!solo || p1Target() === 1)) lock(1, false);
      else if (ready[0]) lock(0, false);
      else { playUi('back'); back(); }
    };
    const onKey = (e: KeyboardEvent) => {
      const p1Target: 0 | 1 = (solo && st.current.ready[0] ? 1 : 0);
      if (e.code === 'Escape') escape();
      else if (P1_LEFT.includes(e.code)) move(p1Target, -1);
      else if (P1_RIGHT.includes(e.code)) move(p1Target, 1);
      else if (P1_OK.includes(e.code)) lock(p1Target, true);
      else if (P1_BACK.includes(e.code)) lock(p1Target, false);
      else if (P2_LEFT.includes(e.code)) move(1, -1);
      else if (P2_RIGHT.includes(e.code)) move(1, 1);
      else if (P2_OK.includes(e.code)) lock(1, true);
      else if (P2_BACK.includes(e.code)) lock(1, false);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    // Gamepads: pad 0 drives P1 (or the dummy in training), pad 1 drives P2. B/Y unlocks or backs out.
    const stop = pollPads((pads) => {
      const p0 = pads[0] ?? 0, p1 = pads[1] ?? 0;
      if (p0 & NAV.left) move(p1Target(), -1);
      if (p0 & NAV.right) move(p1Target(), 1);
      if (p0 & NAV.ok) lock(p1Target(), true);
      if (p0 & NAV.back) escape();
      if (p1 & NAV.left) move(1, -1);
      if (p1 & NAV.right) move(1, 1);
      if (p1 & NAV.ok) lock(1, true);
      if (p1 & NAV.back) { if (st.current.ready[1]) lock(1, false); else escape(); }
    });
    return () => { window.removeEventListener('keydown', onKey); stop(); };
  }, [solo, back]);

  // Both locked: hold the reveal, then start.
  useEffect(() => {
    if (!both) return;
    const t = setTimeout(() => {
      const p1 = CHARACTER_IDS[st.current.cursor[0]]!;
      // Arcade: the ladder's first bout supplies the opponent, difficulty and stage.
      if (arcade) {
        const b = arcadeLadder(p1)[0]!;
        go({ name: 'fight', p1, p2: b.opponent, seed: (Math.random() * 0xffffffff) >>> 0, stage: b.stage, training: false, cpu: b.difficulty, arcade: { player: p1, bout: 0 } });
        return;
      }
      const p2 = CHARACTER_IDS[st.current.cursor[1]]!;
      go({ name: 'fight', p1, p2, seed: (Math.random() * 0xffffffff) >>> 0, stage: loadStage(localStorage, STAGE_COUNT), training, cpu });
    }, REVEAL_MS);
    return () => clearTimeout(t);
  }, [both, go, training, cpu, arcade]);

  const click = (p: 0 | 1, i: number) => {
    if (ready[p]) return;
    playUi('move');
    setCursor((c) => { const n = [...c] as [number, number]; n[p] = i; return n; });
  };
  const toggle = (p: 0 | 1) => {
    playUi(ready[p] ? 'back' : 'lock');
    setReady((r) => { const n = [...r] as [boolean, boolean]; n[p] = !r[p]; return n; });
  };

  return (
    <div className="title-bg relative h-full w-full overflow-hidden" data-testid="select" data-ready={`${ready[0] ? 1 : 0}${ready[1] ? 1 : 0}`} data-cursor={`${cursor[0]}${p2Index}`} data-training={training ? 1 : 0} data-cpu={cpu ?? ''} data-arcade={arcade ? 1 : 0}>
      <div className="scanlines absolute inset-0 opacity-70" />
      <motion.div className="absolute inset-y-0 left-0 w-1/2 bg-p1/10" style={{ clipPath: 'polygon(0 0, 100% 0, 85% 100%, 0 100%)' }} initial={{ x: -200 }} animate={{ x: 0 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }} />
      <motion.div className="absolute inset-y-0 right-0 w-1/2 bg-p2/10" style={{ clipPath: 'polygon(15% 0, 100% 0, 100% 100%, 0 100%)' }} initial={{ x: 200 }} animate={{ x: 0 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }} />

      <div className="relative z-10 flex h-full flex-col px-[6vw] py-[5vh]">
        <motion.div className="text-center" initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.1 }}>
          <div className="display text-[clamp(48px,7vw,88px)] leading-none text-white">CHOOSE YOUR <span className="text-gold">FIGHTER</span></div>
          <div className="mt-1 text-xs uppercase tracking-[0.35em] text-mist">{arcade ? 'Arcade - pick your fighter, the ladder picks the rest' : training ? 'Training - pick yourself, then the dummy' : cpu ? `Versus CPU (${cpu}) - pick yourself, then your opponent` : 'Local versus - both players pick at once'}</div>
        </motion.div>

        <div className="flex flex-1 items-center justify-between gap-8">
          <Panel p={0} id={CHARACTER_IDS[cursor[0]]!} ready={ready[0]} onToggle={() => toggle(0)} />

          <motion.div className="flex flex-col items-center gap-5" initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.25 }}>
            <div className="grid grid-cols-3 gap-4">
              {CHARACTER_IDS.map((id, i) => {
                const f = FIGHTERS[id];
                const c1 = cursor[0] === i, c2 = p2Index === i;
                return (
                  <div key={id} className="relative">
                    <button data-testid={`cell-${id}`} onClick={() => click(solo && ready[0] ? 1 : 0, i)} onContextMenu={(e) => { e.preventDefault(); click(1, i); }}
                      className="display relative h-40 w-32 overflow-hidden border-2 border-white/15 bg-ink-2/85 text-left transition-transform hover:-translate-y-0.5">
                      <div className="absolute inset-x-0 bottom-0 h-1/2 bg-white/5 blur-xl" />
                      <div className="absolute inset-x-3 bottom-3">
                        <div className="text-4xl uppercase leading-none text-white">{f.name}</div>
                        <div className="font-ui text-[10px] uppercase tracking-widest text-mist">{f.archetype}</div>
                      </div>
                    </button>
                    {c1 && <Cursor p={0} locked={ready[0]} />}
                    {c2 && <Cursor p={1} locked={ready[1]} />}
                  </div>
                );
              })}
            </div>
            <div className="display text-6xl text-gold">VS</div>
          </motion.div>

          <Panel p={1} id={CHARACTER_IDS[p2Index]!} ready={arcade ? ready[0] : ready[1]} onToggle={() => { if (!arcade) toggle(1); }} action={arcade ? 'FIRST OPPONENT' : undefined} />
        </div>

        <div className="flex justify-between text-xs uppercase tracking-widest text-mist">
          <span className="text-p1/90">P1 <kbd>A</kbd> <kbd>D</kbd> move · <kbd>U</kbd>/<kbd>J</kbd> lock in · <kbd>I</kbd>/<kbd>K</kbd> unlock</span>
          <span><kbd>Esc</kbd> back</span>
          {arcade
            ? <span className="text-gold/90">Ladder: easy · normal · hard, finishing against your own fighter</span>
            : <span className="text-p2/90">P2 <kbd>←</kbd> <kbd>→</kbd> move · <kbd>Num4</kbd>/<kbd>Num5</kbd> lock in · <kbd>Num1</kbd>/<kbd>Num2</kbd> unlock</span>}
        </div>
      </div>

      <AnimatePresence>
        {both && <Reveal p1={CHARACTER_IDS[cursor[0]]!} p2={CHARACTER_IDS[p2Index]!} />}
      </AnimatePresence>
    </div>
  );
}

function Cursor({ p, locked }: { p: 0 | 1; locked: boolean }) {
  const color = p === 0 ? 'border-p1' : 'border-p2';
  const tag = p === 0 ? 'bg-p1' : 'bg-p2';
  // P1's ring sits a little outside P2's so both are visible on the same cell.
  const inset = p === 0 ? '-inset-1.5' : '-inset-3';
  return (
    <motion.div layout className={`pointer-events-none absolute ${inset} border-2 ${color} ${locked ? 'shadow-[0_0_18px_rgba(245,197,66,0.6)] !border-gold' : ''}`}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
      <div className={`display absolute ${p === 0 ? '-bottom-3 -left-2' : '-right-2 -top-3'} px-1.5 text-xs text-ink ${locked ? 'bg-gold' : tag}`}>P{p + 1}{locked ? ' OK' : ''}</div>
    </motion.div>
  );
}

function Panel({ p, id, ready, onToggle, action }: { p: 0 | 1; id: CharacterId; ready: boolean; onToggle: () => void; /** Overrides the LOCK IN label where the side is not the player's to lock (arcade's P2). */ action?: string | undefined }) {
  const f = FIGHTERS[id];
  const text = p === 0 ? 'text-p1' : 'text-p2';
  const fill = p === 0 ? 'bg-p1' : 'bg-p2';
  const border = ready ? 'border-gold shadow-[0_0_30px_rgba(245,197,66,0.35)]' : p === 0 ? 'border-p1/60' : 'border-p2/60';
  return (
    <motion.div data-testid={`panel-p${p + 1}`} data-fighter={id} data-ready={ready}
      className={`relative w-[24vw] min-w-[220px] max-w-[340px] border-2 ${border} bg-ink-2/80 p-5 transition-colors ${p === 1 ? 'text-right' : ''}`}
      initial={{ x: p === 0 ? -40 : 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 0.2 }}>
      <div className={`display text-sm ${text}`}>PLAYER {p + 1}</div>
      <AnimatePresence mode="wait">
        <motion.div key={id} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={{ duration: 0.15 }}>
          <div className="display text-[clamp(56px,7vw,96px)] uppercase leading-[0.9] text-white">{f.name}</div>
          <div className={`display text-lg uppercase tracking-wider ${text}`}>{f.archetype}</div>
          <p className="mt-2 min-h-[2.5rem] text-xs leading-snug text-mist">{f.tagline}</p>
          <div className="mt-4 space-y-2">
            {(['speed', 'power', 'range'] as const).map((k) => (
              <div key={k} className={`flex items-center gap-2 ${p === 1 ? 'flex-row-reverse' : ''}`}>
                <div className="w-12 text-[10px] uppercase tracking-widest text-mist">{k}</div>
                <div className={`flex gap-1 ${p === 1 ? 'flex-row-reverse' : ''}`}>
                  {[1, 2, 3, 4, 5].map((n) => <div key={n} className={`h-2 w-6 ${n <= f.stats[k] ? fill : 'bg-white/10'}`} />)}
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      </AnimatePresence>
      <button onClick={onToggle} className={`display mt-5 w-full border-2 py-2 text-2xl transition-colors ${ready ? 'border-gold bg-gold text-ink' : 'border-white/25 text-white/80 hover:border-gold hover:text-gold'}`}>
        {action ?? (ready ? 'LOCKED IN' : 'LOCK IN')}
      </button>
    </motion.div>
  );
}

/** Portrait reveal: both names slam in from their sides and meet at VS before the fight loads. */
function Reveal({ p1, p2 }: { p1: CharacterId; p2: CharacterId }) {
  return (
    <motion.div data-testid="reveal" className="absolute inset-0 z-20 flex items-center justify-center overflow-hidden bg-ink/85"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
      <motion.div className="display absolute left-0 w-1/2 text-right text-[clamp(96px,16vw,220px)] uppercase leading-none text-p1 pr-[6vw]"
        initial={{ x: '-100%' }} animate={{ x: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.9, 0.2, 1] }}>{FIGHTERS[p1].name}</motion.div>
      <motion.div className="display absolute right-0 w-1/2 text-left text-[clamp(96px,16vw,220px)] uppercase leading-none text-p2 pl-[6vw]"
        initial={{ x: '100%' }} animate={{ x: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.9, 0.2, 1] }}>{FIGHTERS[p2].name}</motion.div>
      <motion.div className="display relative z-10 text-8xl text-gold drop-shadow-[0_0_30px_rgba(245,197,66,0.9)]"
        initial={{ scale: 3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.3, duration: 0.25 }}>VS</motion.div>
    </motion.div>
  );
}
