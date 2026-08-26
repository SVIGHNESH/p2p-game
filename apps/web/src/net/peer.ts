import type { ServerMessage } from '@gamep2p/protocol';
import { SignalingClient, fetchIceConfig, type RoomRef } from './signaling.js';

export type LobbyStage = 'signaling' | 'waiting' | 'ice' | 'connected' | 'failed';
export type PathKind = 'direct' | 'relayed' | 'unknown';

export interface PeerHandlers {
  onStage(stage: LobbyStage, detail?: string): void;
  onSlot(slot: 1 | 2): void;
  onPeerLeft(): void;
  onData(bytes: Uint8Array): void;
  onError(message: string): void;
}

/**
 * One WebRTC peer link: signaling WS -> RTCPeerConnection -> unreliable, unordered DataChannel.
 * P1 (slot 1) is always the offerer; P2 answers. Either side may arrive first: P1 waits for
 * `peer-joined` before offering, P2 waits for the offer.
 */
export class PeerLink {
  slot: 1 | 2 | null = null;
  path: PathKind = 'unknown';
  private sig: SignalingClient;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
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
    // Game traffic: no retransmits, no ordering. Redundant INPUT windows cover loss.
    this.attachChannel(pc.createDataChannel('game', { ordered: false, maxRetransmits: 0 }));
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
   * Detach the DataChannel so it can be transferred to a Worker (Chromium 138+). After this the
   * link no longer receives or sends game data; `onPeerLeft` still fires from the connection state.
   */
  takeChannel(): RTCDataChannel | null {
    const dc = this.dc;
    if (!dc) return null;
    dc.onmessage = null;
    dc.onclose = null;
    dc.onopen = null;
    this.dc = null;
    if (this.pc) this.pc.onconnectionstatechange = () => {
      const s = this.pc?.connectionState;
      if ((s === 'failed' || s === 'closed' || s === 'disconnected') && !this.closed) this.h.onPeerLeft();
    };
    return dc;
  }

  /** Undo `takeChannel()` when the transfer was refused (DataCloneError on non-Chromium). */
  restoreChannel(dc: RTCDataChannel): void {
    this.attachChannel(dc, false);
  }

  /** True while this link still owns an open DataChannel (false after a Worker transfer or close). */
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
