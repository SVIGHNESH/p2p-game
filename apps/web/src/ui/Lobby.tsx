import { loadInputDelay, loadStage } from '../prefs.js';
import { clampStage, STAGE_COUNT } from '../render/stages.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { decode, encode, MsgType } from '@gamep2p/protocol';
import { PeerLink, type LobbyStage, type PathKind } from '../net/peer.js';
import { createRoom, inviteLink, roomFromHash, type RoomRef } from '../net/signaling.js';
import { CHARACTER_IDS, type CharacterId } from '../match.js';
import type { Screen } from './App.js';

export interface OnlineStart { room: RoomRef; link: PeerLink; local: 0 | 1; p1: CharacterId; p2: CharacterId; seed: number; inputDelay: number; /** Cosmetic stage index; P1's Title pick wins. */ stage: number }

interface Props { go: (s: Screen) => void; back: () => void; initialRoom: RoomRef | null }

const STAGES: LobbyStage[] = ['signaling', 'waiting', 'ice', 'connected'];
const LABEL: Record<LobbyStage, string> = { signaling: 'Signaling', waiting: 'Waiting for opponent', ice: 'Connecting P2P', connected: 'Connected', failed: 'Failed' };

/**
 * Online lobby. Create -> share link; Join -> paste code+token or arrive via link.
 * Once the DataChannel is open both sides exchange SELECT/READY; P1 sends START.
 */
export function Lobby({ go, back, initialRoom }: Props) {
  const [room, setRoom] = useState<RoomRef | null>(initialRoom);
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<LobbyStage | null>(null);
  const [path, setPath] = useState<PathKind>('unknown');
  const [slot, setSlot] = useState<1 | 2 | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pick, setPick] = useState<CharacterId>('kael');
  const [peerPick, setPeerPick] = useState<CharacterId | null>(null);
  const [ready, setReady] = useState(false);
  const [peerReady, setPeerReady] = useState(false);
  const [peerStage, setPeerStage] = useState(0);
  const myStage = useRef(loadStage(localStorage, STAGE_COUNT));
  const link = useRef<PeerLink | null>(null);
  const started = useRef(false);
  // Refs mirror state for the DataChannel handler, which is created once.
  const st = useRef({ pick, peerPick, ready, peerReady, slot, peerStage });
  st.current = { pick, peerPick, ready, peerReady, slot, peerStage };

  const finish = useCallback((seed: number, inputDelay: number) => {
    if (started.current || !link.current || !room) return;
    started.current = true;
    const s = st.current;
    const me = s.slot === 1 ? 0 : 1;
    const p1 = me === 0 ? s.pick : (s.peerPick ?? 'brak');
    const p2 = me === 1 ? s.pick : (s.peerPick ?? 'brak');
    // The stage is P1's choice; P2 learned it from P1's SELECT.
    const stage = me === 0 ? myStage.current : s.peerStage;
    go({ name: 'online-fight', start: { room, link: link.current, local: me, p1, p2, seed, inputDelay, stage } });
  }, [go, room]);

  // Connect whenever we have a room.
  useEffect(() => {
    if (!room) return;
    setError(null);
    const l = new PeerLink(room, {
      onStage: (s, detail) => { setStage(s); if (s === 'connected' && (detail === 'direct' || detail === 'relayed')) setPath(detail); },
      onSlot: setSlot,
      onPeerLeft: () => { if (!started.current) { setPeerPick(null); setPeerReady(false); setReady(false); setStage('waiting'); setPath('unknown'); } },
      onError: setError,
      onData: (bytes) => {
        let m; try { m = decode(bytes); } catch { return; }
        if (m.type === MsgType.SELECT) { setPeerPick(CHARACTER_IDS[m.character] ?? 'kael'); setPeerStage(clampStage(m.stage)); }
        else if (m.type === MsgType.READY) setPeerReady(true);
        else if (m.type === MsgType.START) finish(m.seed, m.inputDelay);
        else if (m.type === MsgType.BYE) { setPeerReady(false); setPeerPick(null); }
      },
    });
    link.current = l;
    l.connect().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => { if (!started.current) l.close(); link.current = null; };
  }, [room, finish]);

  // Announce our pick whenever it changes while connected.
  useEffect(() => {
    if (stage === 'connected') link.current?.send(encode({ type: MsgType.SELECT, character: CHARACTER_IDS.indexOf(pick), stage: myStage.current }));
  }, [pick, stage]);

  // P1 starts the match once both are ready. Resend SELECT+READY briefly in case the peer missed one (channel is unreliable).
  useEffect(() => {
    if (stage !== 'connected' || !ready) return;
    const send = () => {
      link.current?.send(encode({ type: MsgType.SELECT, character: CHARACTER_IDS.indexOf(pick), stage: myStage.current }));
      link.current?.send(encode({ type: MsgType.READY }));
    };
    send();
    const id = setInterval(send, 300);
    return () => clearInterval(id);
  }, [ready, stage, pick]);

  useEffect(() => {
    if (slot !== 1 || !ready || !peerReady || stage !== 'connected') return;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const inputDelay = loadInputDelay();
    // START is sent several times; P2 ignores repeats via `started`.
    const bytes = encode({ type: MsgType.START, seed, inputDelay });
    for (let i = 0; i < 5; i++) setTimeout(() => link.current?.send(bytes), i * 60);
    const t = setTimeout(() => finish(seed, inputDelay), 120);
    return () => clearTimeout(t);
  }, [slot, ready, peerReady, stage, finish]);

  const create = async () => {
    try {
      const r = await createRoom();
      history.replaceState(null, '', `#room=${r.code}&token=${r.token}`);
      setRoom(r);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const join = () => {
    const ref = roomFromHash(code.includes('#') ? code.slice(code.indexOf('#')) : code) ?? roomFromHash(code.trim());
    if (!ref) { setError('Paste the full invite link'); return; }
    setRoom(ref);
  };
  const copy = async () => {
    if (!room) return;
    await navigator.clipboard.writeText(inviteLink(room)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const leave = () => { history.replaceState(null, '', location.pathname); back(); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.code === 'Escape' && (e.target as HTMLElement)?.tagName !== 'INPUT') leave(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="title-bg relative h-full w-full overflow-hidden">
      <div className="scanlines absolute inset-0 opacity-70" />
      <div className="relative z-10 flex h-full flex-col px-[8vw] py-[6vh]">
        <motion.div initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
          <div className="display text-[clamp(64px,9vw,120px)] leading-[0.85] text-white">PLAY <span className="text-gold">ONLINE</span></div>
          <div className="mt-2 text-xs uppercase tracking-[0.35em] text-mist">Peer to peer rollback · share one link</div>
        </motion.div>

        <div className="mt-10 grid flex-1 grid-cols-[1.1fr_1fr] gap-12">
          <AnimatePresence mode="wait">
            {!room ? (
              <motion.div key="pick" className="space-y-8" initial={{ x: -30, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ opacity: 0 }}>
                <button onClick={create} className="group block w-full border-2 border-gold bg-ink-2/80 p-6 text-left transition-transform hover:-translate-y-0.5">
                  <div className="display text-4xl text-gold">CREATE ROOM</div>
                  <div className="text-xs uppercase tracking-widest text-mist">Get an invite link to send to a friend</div>
                </button>
                <div className="border-2 border-white/15 bg-ink-2/80 p-6">
                  <div className="display text-4xl text-white">JOIN ROOM</div>
                  <div className="mb-3 text-xs uppercase tracking-widest text-mist">Paste an invite link</div>
                  <div className="flex gap-2">
                    <input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.code === 'Enter' && join()}
                      placeholder="https://…/#room=ABCDEF&token=…" spellCheck={false}
                      className="min-w-0 flex-1 border border-white/20 bg-black/40 px-3 py-2 font-mono text-sm text-white outline-none focus:border-gold" />
                    <button onClick={join} className="display border border-white/30 px-5 text-2xl text-white hover:border-gold hover:text-gold">GO</button>
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div key="room" className="space-y-6" initial={{ x: -30, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ opacity: 0 }}>
                <div className="border-2 border-white/15 bg-ink-2/80 p-6">
                  <div className="text-xs uppercase tracking-widest text-mist">Room code</div>
                  <div className="display text-[80px] leading-none tracking-[0.15em] text-white">{room.code}</div>
                  <div className="mt-3 flex items-center gap-3">
                    <button onClick={copy} className="display border border-gold px-4 py-1 text-xl text-gold hover:bg-gold hover:text-ink">{copied ? 'COPIED' : 'COPY INVITE LINK'}</button>
                    <span className="text-[10px] uppercase tracking-widest text-mist">{slot ? `You are P${slot}` : ''}</span>
                  </div>
                </div>
                <ol className="space-y-2">
                  {STAGES.map((s, i) => {
                    const cur = stage ? STAGES.indexOf(stage) : -1;
                    const done = cur > i || stage === 'connected';
                    const active = stage === s;
                    return (
                      <li key={s} className="flex items-center gap-3">
                        <span className={`pip ${done || active ? 'on' : ''} ${active && !done ? 'animate-pulse' : ''}`} />
                        <span className={`display text-2xl ${done ? 'text-white' : active ? 'text-gold' : 'text-white/30'}`}>{LABEL[s]}</span>
                        {s === 'connected' && stage === 'connected' && path !== 'unknown' && (
                          <span className={`text-[10px] uppercase tracking-widest ${path === 'direct' ? 'text-emerald-400' : 'text-gold'}`}>{path}</span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </motion.div>
            )}
          </AnimatePresence>

          <motion.div className="flex flex-col justify-between" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.2 }}>
            <div>
              <div className="text-xs uppercase tracking-widest text-mist">Your fighter</div>
              <div className="mt-2 flex gap-3">
                {CHARACTER_IDS.map((id) => (
                  <button key={id} disabled={ready} onClick={() => setPick(id)}
                    className={`display h-32 w-28 border-2 bg-ink-2/80 text-3xl uppercase transition-transform hover:-translate-y-0.5 disabled:opacity-60 ${pick === id ? (slot === 2 ? 'border-p2 text-p2' : 'border-p1 text-p1') : 'border-white/15 text-white/60'}`}>{id}</button>
                ))}
              </div>
              <div className="mt-6 text-xs uppercase tracking-widest text-mist">Opponent</div>
              <div className="display mt-1 text-3xl uppercase text-white/80">{peerPick ?? (stage === 'connected' ? 'choosing…' : '-')} {peerReady && <span className="text-lg text-gold">READY</span>}</div>
            </div>
            <div className="space-y-3">
              <button disabled={stage !== 'connected'} onClick={() => setReady((r) => !r)}
                className={`display w-full border-2 py-3 text-4xl transition-colors disabled:opacity-30 ${ready ? 'border-gold bg-gold text-ink' : 'border-gold text-gold hover:bg-gold/10'}`}>
                {ready ? (peerReady ? 'STARTING…' : 'READY - WAITING') : 'READY'}
              </button>
              <button onClick={leave} className="w-full text-xs uppercase tracking-widest text-mist hover:text-white">Esc · leave lobby</button>
            </div>
          </motion.div>
        </div>
        {error && <div className="mt-4 border border-p1/60 bg-p1/15 px-4 py-2 font-mono text-sm text-white">{error}</div>}
      </div>
    </div>
  );
}
