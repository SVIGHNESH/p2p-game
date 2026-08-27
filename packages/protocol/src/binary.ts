/**
 * DataChannel binary protocol. All integers little-endian.
 *
 *  0x01 INPUT   frame u32 (frame of inputs[0]), count u8, inputs[count] u16 (ascending frames)
 *  0x02 PING    timestamp u32 (ms, wraps)
 *  0x03 PONG    timestamp u32 (echoed PING timestamp)
 *  0x04 HASH    frame u32, hash u32 (FNV-1a of the sim state array)
 *  0x05 SELECT  character u8, stage u8
 *  0x06 READY
 *  0x07 START   seed u32, inputDelay u8
 *  0x08 REMATCH
 *  0x09 BYE
 *  0x0A FORFEIT (lobby channel, mid-match: the sender concedes the match)
 */
export const enum MsgType {
  INPUT = 0x01,
  PING = 0x02,
  PONG = 0x03,
  HASH = 0x04,
  SELECT = 0x05,
  READY = 0x06,
  START = 0x07,
  REMATCH = 0x08,
  BYE = 0x09,
  FORFEIT = 0x0a,
}

/** Max inputs carried per INPUT message (current + 8 of redundancy, with headroom). */
export const MAX_INPUTS_PER_MSG = 16;

export type InputMsg = { type: MsgType.INPUT; frame: number; inputs: number[] };
export type PingMsg = { type: MsgType.PING; timestamp: number };
export type PongMsg = { type: MsgType.PONG; timestamp: number };
export type HashMsg = { type: MsgType.HASH; frame: number; hash: number };
export type SelectMsg = { type: MsgType.SELECT; character: number; stage: number };
export type ReadyMsg = { type: MsgType.READY };
export type StartMsg = { type: MsgType.START; seed: number; inputDelay: number };
export type RematchMsg = { type: MsgType.REMATCH };
export type ByeMsg = { type: MsgType.BYE };
export type ForfeitMsg = { type: MsgType.FORFEIT };

export type Message =
  | InputMsg
  | PingMsg
  | PongMsg
  | HashMsg
  | SelectMsg
  | ReadyMsg
  | StartMsg
  | RematchMsg
  | ByeMsg | ForfeitMsg;

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

function assertU8(v: number, name: string): void {
  if (!Number.isInteger(v) || v < 0 || v > 0xff) throw new ProtocolError(`${name} out of u8 range: ${v}`);
}
function assertU16(v: number, name: string): void {
  if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new ProtocolError(`${name} out of u16 range: ${v}`);
}
function assertU32(v: number, name: string): void {
  if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new ProtocolError(`${name} out of u32 range: ${v}`);
}

/**
 * Preallocated encoder. `encode*` methods return a view into an internal buffer
 * that is valid until the next call; copy it if you need to keep it.
 * Zero allocation per call, suitable for use inside the 60 Hz tick.
 */
export class Encoder {
  private readonly buf: ArrayBuffer;
  private readonly view: DataView;
  private readonly bytes: Uint8Array;

  constructor(capacity = 64) {
    this.buf = new ArrayBuffer(capacity);
    this.view = new DataView(this.buf);
    this.bytes = new Uint8Array(this.buf);
  }

  private out(len: number): Uint8Array {
    return this.bytes.subarray(0, len);
  }

  encodeInput(frame: number, inputs: ArrayLike<number>): Uint8Array {
    assertU32(frame, 'frame');
    const count = inputs.length;
    if (count < 1 || count > MAX_INPUTS_PER_MSG) throw new ProtocolError(`input count out of range: ${count}`);
    this.view.setUint8(0, MsgType.INPUT);
    this.view.setUint32(1, frame, true);
    this.view.setUint8(5, count);
    for (let i = 0; i < count; i++) {
      const v = inputs[i]!;
      assertU16(v, `inputs[${i}]`);
      this.view.setUint16(6 + i * 2, v, true);
    }
    return this.out(6 + count * 2);
  }

  encodePing(timestamp: number): Uint8Array {
    return this.encodeTs(MsgType.PING, timestamp);
  }
  encodePong(timestamp: number): Uint8Array {
    return this.encodeTs(MsgType.PONG, timestamp);
  }
  private encodeTs(type: MsgType, timestamp: number): Uint8Array {
    assertU32(timestamp, 'timestamp');
    this.view.setUint8(0, type);
    this.view.setUint32(1, timestamp, true);
    return this.out(5);
  }

  encodeHash(frame: number, hash: number): Uint8Array {
    assertU32(frame, 'frame');
    assertU32(hash, 'hash');
    this.view.setUint8(0, MsgType.HASH);
    this.view.setUint32(1, frame, true);
    this.view.setUint32(5, hash, true);
    return this.out(9);
  }

  encodeSelect(character: number, stage: number): Uint8Array {
    assertU8(character, 'character');
    assertU8(stage, 'stage');
    this.view.setUint8(0, MsgType.SELECT);
    this.view.setUint8(1, character);
    this.view.setUint8(2, stage);
    return this.out(3);
  }

  encodeReady(): Uint8Array {
    this.view.setUint8(0, MsgType.READY);
    return this.out(1);
  }

  encodeStart(seed: number, inputDelay: number): Uint8Array {
    assertU32(seed, 'seed');
    assertU8(inputDelay, 'inputDelay');
    this.view.setUint8(0, MsgType.START);
    this.view.setUint32(1, seed, true);
    this.view.setUint8(5, inputDelay);
    return this.out(6);
  }

  encodeRematch(): Uint8Array {
    this.view.setUint8(0, MsgType.REMATCH);
    return this.out(1);
  }

  encodeBye(): Uint8Array {
    this.view.setUint8(0, MsgType.BYE);
    return this.out(1);
  }
  encodeForfeit(): Uint8Array {
    this.view.setUint8(0, MsgType.FORFEIT);
    return this.out(1);
  }
}

/** Convenience wrapper: encodes any Message object (allocates). */
export function encode(msg: Message, enc = new Encoder()): Uint8Array {
  switch (msg.type) {
    case MsgType.INPUT: return enc.encodeInput(msg.frame, msg.inputs).slice();
    case MsgType.PING: return enc.encodePing(msg.timestamp).slice();
    case MsgType.PONG: return enc.encodePong(msg.timestamp).slice();
    case MsgType.HASH: return enc.encodeHash(msg.frame, msg.hash).slice();
    case MsgType.SELECT: return enc.encodeSelect(msg.character, msg.stage).slice();
    case MsgType.READY: return enc.encodeReady().slice();
    case MsgType.START: return enc.encodeStart(msg.seed, msg.inputDelay).slice();
    case MsgType.REMATCH: return enc.encodeRematch().slice();
    case MsgType.BYE: return enc.encodeBye().slice();
    case MsgType.FORFEIT: return enc.encodeForfeit().slice();
  }
}

/**
 * Decode one message. Throws ProtocolError on unknown type, truncated
 * payload, or trailing bytes (strict framing: one message per datagram).
 */
export function decode(data: Uint8Array): Message {
  if (data.length < 1) throw new ProtocolError('empty message');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const type = view.getUint8(0);
  const need = (n: number): void => {
    if (data.length !== n) throw new ProtocolError(`type 0x${type.toString(16)}: expected ${n} bytes, got ${data.length}`);
  };
  switch (type) {
    case MsgType.INPUT: {
      if (data.length < 6) throw new ProtocolError('INPUT truncated header');
      const frame = view.getUint32(1, true);
      const count = view.getUint8(5);
      if (count < 1 || count > MAX_INPUTS_PER_MSG) throw new ProtocolError(`INPUT bad count ${count}`);
      need(6 + count * 2);
      const inputs = new Array<number>(count);
      for (let i = 0; i < count; i++) inputs[i] = view.getUint16(6 + i * 2, true);
      return { type: MsgType.INPUT, frame, inputs };
    }
    case MsgType.PING:
      need(5);
      return { type: MsgType.PING, timestamp: view.getUint32(1, true) };
    case MsgType.PONG:
      need(5);
      return { type: MsgType.PONG, timestamp: view.getUint32(1, true) };
    case MsgType.HASH:
      need(9);
      return { type: MsgType.HASH, frame: view.getUint32(1, true), hash: view.getUint32(5, true) };
    case MsgType.SELECT:
      need(3);
      return { type: MsgType.SELECT, character: view.getUint8(1), stage: view.getUint8(2) };
    case MsgType.READY:
      need(1);
      return { type: MsgType.READY };
    case MsgType.START:
      need(6);
      return { type: MsgType.START, seed: view.getUint32(1, true), inputDelay: view.getUint8(5) };
    case MsgType.REMATCH:
      need(1);
      return { type: MsgType.REMATCH };
    case MsgType.BYE:
      need(1);
      return { type: MsgType.BYE };
    case MsgType.FORFEIT:
      need(1);
      return { type: MsgType.FORFEIT };
    default:
      throw new ProtocolError(`unknown message type 0x${type.toString(16)}`);
  }
}
