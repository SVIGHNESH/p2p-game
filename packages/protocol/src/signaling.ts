import { z } from 'zod';

/**
 * JSON signaling messages over the WebSocket. Shared by apps/web and apps/server.
 * Client -> server: join, offer, answer, ice, leave
 * Server -> client: slot, peer-joined, offer, answer, ice, leave, error
 * (offer/answer/ice are relayed verbatim to the other peer in the room.)
 */

export const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/; // 6 chars, no 0/O/1/I ambiguity
export const RoomCode = z.string().regex(ROOM_CODE_RE);
export const RoomToken = z.string().min(16).max(128);
export const Slot = z.union([z.literal(1), z.literal(2)]);
export type Slot = z.infer<typeof Slot>;

export const SdpSchema = z.object({
  type: z.enum(['offer', 'answer']),
  sdp: z.string().min(1).max(64 * 1024),
});

export const IceCandidateSchema = z.object({
  candidate: z.string().max(2048),
  sdpMid: z.string().nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).nullable().optional(),
  usernameFragment: z.string().nullable().optional(),
});

export const ClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join') }),
  z.object({ type: z.literal('offer'), sdp: SdpSchema }),
  z.object({ type: z.literal('answer'), sdp: SdpSchema }),
  z.object({ type: z.literal('ice'), candidate: IceCandidateSchema }),
  z.object({ type: z.literal('leave') }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export const ServerErrorCode = z.enum([
  'room-not-found',
  'room-full',
  'bad-token',
  'bad-message',
  'rate-limited',
  'not-joined',
]);
export type ServerErrorCode = z.infer<typeof ServerErrorCode>;

export const ServerMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('slot'), slot: Slot, peerPresent: z.boolean() }),
  z.object({ type: z.literal('peer-joined'), slot: Slot }),
  z.object({ type: z.literal('offer'), sdp: SdpSchema }),
  z.object({ type: z.literal('answer'), sdp: SdpSchema }),
  z.object({ type: z.literal('ice'), candidate: IceCandidateSchema }),
  z.object({ type: z.literal('leave'), slot: Slot }),
  z.object({ type: z.literal('error'), code: ServerErrorCode, message: z.string().max(256) }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/** HTTP payloads */
export const CreateRoomResponseSchema = z.object({ code: RoomCode, token: RoomToken });
export type CreateRoomResponse = z.infer<typeof CreateRoomResponseSchema>;

export const IceServerSchema = z.object({
  urls: z.union([z.string(), z.array(z.string()).min(1)]),
  username: z.string().optional(),
  credential: z.string().optional(),
});
export const IceConfigResponseSchema = z.object({
  iceServers: z.array(IceServerSchema),
  ttlSeconds: z.number().int().positive(),
});
export type IceConfigResponse = z.infer<typeof IceConfigResponseSchema>;

/** Parse a raw WS text frame into a validated client message, or null if invalid. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > 80 * 1024) return null;
  try {
    const r = ClientMessageSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const r = ServerMessageSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
