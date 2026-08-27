import { describe, expect, it } from 'vitest';
import { Encoder, MsgType, ProtocolError, decode, encode, type Message } from '../src/index.js';

describe('binary codec', () => {
  const cases: Message[] = [
    { type: MsgType.INPUT, frame: 0, inputs: [0] },
    { type: MsgType.INPUT, frame: 0xffffffff, inputs: [1, 2, 3, 0xffff, 5, 6, 7, 8, 9] },
    { type: MsgType.PING, timestamp: 123456 },
    { type: MsgType.PONG, timestamp: 0xffffffff },
    { type: MsgType.HASH, frame: 30, hash: 0x811c9dc5 },
    { type: MsgType.SELECT, character: 1, stage: 255 },
    { type: MsgType.READY },
    { type: MsgType.START, seed: 0xdeadbeef, inputDelay: 2 },
    { type: MsgType.REMATCH },
    { type: MsgType.BYE },
    { type: MsgType.FORFEIT },
  ];

  it.each(cases.map((m) => [m.type, m] as const))('round-trips type 0x%s', (_t, msg) => {
    expect(decode(encode(msg))).toEqual(msg);
  });

  it('INPUT wire layout is little-endian with header 0x01', () => {
    const b = encode({ type: MsgType.INPUT, frame: 0x01020304, inputs: [0xaabb] });
    expect(Array.from(b)).toEqual([0x01, 0x04, 0x03, 0x02, 0x01, 1, 0xbb, 0xaa]);
  });

  it('Encoder reuses its buffer (zero-alloc) and accepts typed arrays', () => {
    const enc = new Encoder();
    const a = enc.encodeInput(1, new Uint16Array([7, 8]));
    expect(decode(a.slice())).toEqual({ type: MsgType.INPUT, frame: 1, inputs: [7, 8] });
    // next call reuses the same backing buffer (the previous view is now stale)
    expect(enc.encodeReady().buffer).toBe(a.buffer);
  });

  it('rejects out-of-range fields', () => {
    const enc = new Encoder();
    expect(() => enc.encodeInput(-1, [0])).toThrow(ProtocolError);
    expect(() => enc.encodeInput(0, [])).toThrow(ProtocolError);
    expect(() => enc.encodeInput(0, [0x10000])).toThrow(ProtocolError);
    expect(() => enc.encodeInput(0, new Array(17).fill(0))).toThrow(ProtocolError);
    expect(() => enc.encodeStart(0, 256)).toThrow(ProtocolError);
    expect(() => enc.encodeSelect(300, 0)).toThrow(ProtocolError);
  });

  it('rejects malformed datagrams', () => {
    expect(() => decode(new Uint8Array([]))).toThrow(ProtocolError);
    expect(() => decode(new Uint8Array([0x42]))).toThrow(/unknown/);
    expect(() => decode(new Uint8Array([0x06, 0x00]))).toThrow(/expected 1/);
    expect(() => decode(new Uint8Array([0x01, 0, 0, 0, 0, 2, 1, 0]))).toThrow(/expected 10/);
    expect(() => decode(new Uint8Array([0x01, 0, 0, 0, 0, 0]))).toThrow(/bad count/);
    expect(() => decode(new Uint8Array([0x04, 1, 2, 3]))).toThrow(ProtocolError);
  });

  it('decodes from a view with a non-zero byteOffset', () => {
    const backing = new Uint8Array(20);
    backing.set(encode({ type: MsgType.HASH, frame: 5, hash: 9 }), 4);
    expect(decode(backing.subarray(4, 13))).toEqual({ type: MsgType.HASH, frame: 5, hash: 9 });
  });
});
