import { describe, expect, it } from 'vitest';
import { roomFromHash } from '../src/net/signaling.js';

describe('roomFromHash', () => {
  it('parses the invite hash', () => {
    expect(roomFromHash('#room=ABCDEF&token=abc_123-XYZ')).toEqual({ code: 'ABCDEF', token: 'abc_123-XYZ' });
    expect(roomFromHash('room=ABCDEF&token=t')).toEqual({ code: 'ABCDEF', token: 't' });
  });
  it('rejects hashes missing either field', () => {
    expect(roomFromHash('')).toBeNull();
    expect(roomFromHash('#room=ABCDEF')).toBeNull();
    expect(roomFromHash('#token=x')).toBeNull();
  });
});
