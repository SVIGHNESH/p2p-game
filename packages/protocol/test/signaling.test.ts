import { describe, expect, it } from 'vitest';
import {
  CreateRoomResponseSchema,
  IceConfigResponseSchema,
  RoomCode,
  parseClientMessage,
  parseServerMessage,
} from '../src/index.js';

describe('signaling schemas', () => {
  it('parses valid client messages', () => {
    expect(parseClientMessage('{"type":"join"}')).toEqual({ type: 'join' });
    expect(parseClientMessage('{"type":"offer","sdp":{"type":"offer","sdp":"v=0"}}')).toMatchObject({ type: 'offer' });
    expect(parseClientMessage('{"type":"ice","candidate":{"candidate":"c","sdpMid":"0","sdpMLineIndex":0}}')).toMatchObject({ type: 'ice' });
    expect(parseClientMessage('{"type":"leave"}')).toEqual({ type: 'leave' });
  });

  it('rejects invalid or hostile client input', () => {
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('{"type":"slot","slot":1}')).toBeNull(); // server-only type
    expect(parseClientMessage('{"type":"offer","sdp":{"type":"answer","sdp":""}}')).toBeNull();
    expect(parseClientMessage('{"type":"join","extra":' + '"x"'.repeat(1) + '}')).toEqual({ type: 'join' });
    expect(parseClientMessage('"' + 'a'.repeat(100 * 1024) + '"')).toBeNull();
  });

  it('parses server messages', () => {
    expect(parseServerMessage('{"type":"slot","slot":2,"peerPresent":true}')).toEqual({ type: 'slot', slot: 2, peerPresent: true });
    expect(parseServerMessage('{"type":"slot","slot":3,"peerPresent":true}')).toBeNull();
    expect(parseServerMessage('{"type":"error","code":"room-full","message":"full"}')).toMatchObject({ code: 'room-full' });
    expect(parseServerMessage('{"type":"error","code":"nope","message":"x"}')).toBeNull();
  });

  it('room codes exclude ambiguous glyphs', () => {
    expect(RoomCode.safeParse('ABCDEF').success).toBe(true);
    expect(RoomCode.safeParse('ABC0EF').success).toBe(false);
    expect(RoomCode.safeParse('abcdef').success).toBe(false);
    expect(RoomCode.safeParse('ABCDEFG').success).toBe(false);
  });

  it('HTTP payload schemas', () => {
    expect(CreateRoomResponseSchema.safeParse({ code: 'ABCDEF', token: 'x'.repeat(32) }).success).toBe(true);
    expect(IceConfigResponseSchema.safeParse({ iceServers: [{ urls: 'stun:a' }, { urls: ['turn:a'], username: 'u', credential: 'c' }], ttlSeconds: 3600 }).success).toBe(true);
  });
});
