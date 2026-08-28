import { useCallback, useEffect, useRef, useState } from 'react';
import { decode, encode, MsgType } from '@gamep2p/protocol';
import { Results } from './Results.js';
import { loadInputDelay } from '../prefs.js';
import type { OnlineStart } from './Lobby.js';
import type { MatchTally } from './matchStats.js';

/** Match-end reasons after which both peers are still connected (Fight.tsx). */
const FORFEIT_REASONS = new Set(['you forfeited', 'opponent forfeited']);

interface Props { winner: number; start: OnlineStart; reason: string | null; download: (() => void) | null; rematch: (seed: number, inputDelay: number) => void; back: () => void; tally?: MatchTally | null }

/**
 * Online results: a rematch vote over the still-open DataChannel. Each side resends REMATCH every
 * 300 ms until it sees the peer's; P1 then sends START (new seed) five times and both go straight
 * back into the fight with the same characters. Leaving sends BYE so the peer stops waiting.
 */
export function OnlineResults({ winner, start, reason, download, rematch, back, tally }: Props) {
  const { link, local } = start;
  // A forfeit ends the match with the connection intact, so a rematch is still possible; every other
  // reason (opponent left / disconnected / desync) means the peer is gone.
  const gone = reason !== null && !FORFEIT_REASONS.has(reason);
  const [voted, setVoted] = useState(false);
  const [peerVoted, setPeerVoted] = useState(false);
  const [peerLeft, setPeerLeft] = useState(gone);
  const done = useRef(false);

  const finish = useCallback((seed: number, inputDelay: number) => {
    if (done.current) return;
    done.current = true;
    rematch(seed, inputDelay);
  }, [rematch]);

  useEffect(() => {
    if (gone || !link.hasChannel()) { setPeerLeft(true); return; }
    link.rebind({
      onPeerLeft: () => setPeerLeft(true),
      onData: (bytes) => {
        let m; try { m = decode(bytes); } catch { return; }
        if (m.type === MsgType.REMATCH) setPeerVoted(true);
        else if (m.type === MsgType.BYE) setPeerLeft(true);
        else if (m.type === MsgType.START && local === 1) finish(m.seed, m.inputDelay);
      },
    });
    return () => link.rebind({ onData: () => {}, onPeerLeft: () => {} });
  }, [gone, link, local, finish]);

  // Resend our vote until the match restarts (the channel is unreliable and the peer may have
  // voted first, in which case it needs ours to know both agreed).
  useEffect(() => {
    if (!voted || peerLeft) return;
    const bytes = encode({ type: MsgType.REMATCH });
    const send = () => link.send(bytes);
    send();
    const id = setInterval(send, 300);
    return () => clearInterval(id);
  }, [voted, peerLeft, link]);

  // Both agreed: P1 picks the seed and starts.
  useEffect(() => {
    if (!voted || !peerVoted || peerLeft || local !== 0) return;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const inputDelay = loadInputDelay();
    const bytes = encode({ type: MsgType.START, seed, inputDelay });
    const timers = [0, 60, 120, 180, 240].map((ms) => setTimeout(() => link.send(bytes), ms));
    timers.push(setTimeout(() => finish(seed, inputDelay), 120));
    return () => timers.forEach(clearTimeout);
  }, [voted, peerVoted, peerLeft, local, link, finish]);

  const leave = useCallback(() => {
    if (!peerLeft) link.send(encode({ type: MsgType.BYE }));
    back();
  }, [peerLeft, link, back]);

  const status = peerLeft
    ? (gone ? null : 'Opponent left')
    : voted && peerVoted ? 'Rematch! Starting…'
    : voted ? 'Waiting for opponent…'
    : peerVoted ? 'Opponent wants a rematch'
    : null;

  return (
    <Results
      winner={winner} p1={start.p1} p2={start.p2} reason={reason} status={status} download={download} tally={tally ?? null}
      rematch={peerLeft ? null : () => setVoted(true)}
      back={leave}
    />
  );
}
