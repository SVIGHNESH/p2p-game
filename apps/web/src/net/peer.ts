import type { ServerMessage } from '@gamep2p/protocol';
import { SignalingClient, fetchIceConfig, type RoomRef } from './signaling.js';

export type LobbyStage = 'signaling' | 'waiting' | 'ice' | 'connected' | 'failed';
export type PathKind = 'direct' | 'relayed' | 'unknown';

/** First SCTP stream id used for negotiated game channels; the in-band lobby channel takes id 0. */
const GAME_CHANNEL_BASE_ID = 16;

export interface PeerHandlers {
  onStage(stage: LobbyStage, detail?: string): void;
  onSlot(slot: 1 | 2): void;
  onPeerLeft(): void;
  onData(bytes: Uint8Array): void;
  onError(message: string): void;
}

/**
 * One WebRTC peer link: signaling WS -> RTCPeerConnection -> a reliable `lobby` DataChannel owned
 * by the main thread plus one negotiated, unreliable `game` channel per match (see `openGameChannel`).
 * P1 (slot 1) is always the offerer; P2 answers. Either side may arrive first: P1 waits for
 * `peer-joined` before offering, P2 waits for the offer.
 */
export class PeerLink {
  slot: 1 | 2 | null = null;
  path: PathKind = 'unknown';
  private sig: SignalingClient;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  /** Matches started on this connection; each opens a fresh negotiated `game` channel. */
  private matches = 0;
  private pendingIce: RTCIceCandidateInit[] = [];
  private closed = false;

  private h: PeerHandlers;

  /** Swap handlers when the owning screen changes (lobby -> fight). */
  rebind(next: Partial<PeerHandlers>): void {
    this.h = { ...this.h, ...next };
  }

  constructor(private readonly room: RoomRef, h: PeerHandlers) {
    this.h = h;
    this.sig = new SignalingClient(room, {
      onMessage: (m) => void this.onSignal(m).catch((e) => this.fail(e)),
      onClose: (r) => { if (!this.dc || this.dc.readyState !== 'open') this.fail(new Error(r)); },
    });
  }

  async connect(): Promise<void> {
    this.h.onStage('signaling');
    const ice = await fetchIceConfig(this.room);
    if (this.closed) return;
    this.pc = new RTCPeerConnection({ iceServers: ice.iceServers as RTCIceServer[] });
    this.pc.onicecandidate = (ev) => { if (ev.candidate) this.sig.send({ type: 'ice', candidate: ev.candidate.toJSON() as never }); };
    this.pc.oniceconnectionstatechange = () => {
      const s = this.pc?.iceConnectionState;
      if (s === 'failed') this.fail(new Error('ICE failed - no route between peers'));
      else if (s === 'disconnected' && this.dc?.readyState === 'open') this.h.onStage('ice', 'reconnecting');
    };
    this.pc.ondatachannel = (ev) => this.attachChannel(ev.channel);
    await this.sig.connect();
  }

  private async onSignal(m: ServerMessage): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    switch (m.type) {
      case 'slot':
        this.slot = m.slot;
        this.h.onSlot(m.slot);
        if (m.peerPresent && m.slot === 1) await this.offer();
        else if (!m.peerPresent) this.h.onStage('waiting');
        break;
      case 'peer-joined':
        if (this.slot === 1) await this.offer();
        break;
      case 'offer':
        this.h.onStage('ice');
        await pc.setRemoteDescription(m.sdp);
        await this.flushIce();
        await pc.setLocalDescription(await pc.createAnswer());
        this.sig.send({ type: 'answer', sdp: pc.localDescription!.toJSON() as never });
        break;
      case 'answer':
        await pc.setRemoteDescription(m.sdp);
        await this.flushIce();
        break;
      case 'ice':
        if (pc.remoteDescription) await pc.addIceCandidate(m.candidate as RTCIceCandidateInit).catch(() => {});
        else this.pendingIce.push(m.candidate as RTCIceCandidateInit);
        break;
      case 'leave':
        this.h.onPeerLeft();
        break;
      case 'error':
        this.fail(new Error(`${m.code}: ${m.message}`));
        break;
    }
  }

  private async flushIce(): Promise<void> {
    const list = this.pendingIce.splice(0);
    for (const c of list) await this.pc!.addIceCandidate(c).catch(() => {});
  }

  private async offer(): Promise<void> {
    const pc = this.pc!;
    this.h.onStage('ice');
    // Lobby traffic (SELECT/READY/START/REMATCH/BYE) is reliable and ordered; the unreliable game
    // channel is opened per match by `openGameChannel()` so it can be transferred to the Worker.
    this.attachChannel(pc.createDataChannel('lobby'));
    await pc.setLocalDescription(await pc.createOffer());
    this.sig.send({ type: 'offer', sdp: pc.localDescription!.toJSON() as never });
  }

  private attachChannel(dc: RTCDataChannel, announce = true): void {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    const opened = () => {
      void this.detectPath();
      this.h.onStage('connected');
      // Signaling is only needed until the channel opens; the server still gets a clean leave.
      this.sig.close();
    };
    if (announce) {
      // The answerer may see `ondatachannel` with the channel already open.
      if (dc.readyState === 'open') opened();
      else dc.onopen = opened;
    }
    dc.onmessage = (ev) => this.h.onData(new Uint8Array(ev.data as ArrayBuffer));
    dc.onclose = () => { if (!this.closed) this.h.onPeerLeft(); };
  }

  private async detectPath(): Promise<void> {
    if (!this.pc) return;
    const stats = await this.pc.getStats();
    let pairId: string | null = null;
    stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId; });
    if (!pairId) stats.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pairId = r.id; });
    const pair = pairId ? (stats.get(pairId) as { localCandidateId?: string; remoteCandidateId?: string } | undefined) : undefined;
    const local = pair?.localCandidateId ? (stats.get(pair.localCandidateId) as { candidateType?: string } | undefined) : undefined;
    const remote = pair?.remoteCandidateId ? (stats.get(pair.remoteCandidateId) as { candidateType?: string } | undefined) : undefined;
    if (!local && !remote) return;
    this.path = local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'relayed' : 'direct';
    this.h.onStage('connected', this.path);
  }

  /**
   * Open the unreliable, unordered game channel for the next match. Both peers create it with
   * `negotiated: true` and the same id (no SDP round trip), and the main thread never sends or
   * receives on it, which is what lets Chromium 138+ transfer it into the Worker. Game traffic
   * carries redundant INPUT windows, so no retransmits and no ordering.
   */
  openGameChannel(): RTCDataChannel | null {
    if (!this.pc || this.pc.connectionState === 'closed') return null;
    const id = GAME_CHANNEL_BASE_ID + this.matches++;
    return this.pc.createDataChannel('game', { negotiated: true, id, ordered: false, maxRetransmits: 0 });
  }

  /** True while the lobby channel is open (false once the peer or this side closed). */
  hasChannel(): boolean {
    return this.dc?.readyState === 'open';
  }

  send(bytes: Uint8Array): void {
    if (this.dc?.readyState === 'open') this.dc.send(bytes as Uint8Array<ArrayBuffer>);
  }

  private fail(e: unknown): void {
    if (this.closed) return;
    this.h.onStage('failed');
    this.h.onError(e instanceof Error ? e.message : String(e));
  }

  close(): void {
    this.closed = true;
    this.sig.close();
    this.dc?.close();
    this.pc?.close();
    this.dc = null;
    this.pc = null;
  }
}
