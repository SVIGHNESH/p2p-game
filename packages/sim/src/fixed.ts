/** Fixed-point helpers. All positions/velocities are in 1/64 px units. */
export const FP_SHIFT = 6;
export const FP_ONE = 1 << FP_SHIFT; // 64

export function fp(px: number): number {
  return (px * FP_ONE) | 0;
}

/** Integer multiply, wraps like i32. Inputs must be documented to stay in range. */
export const imul = Math.imul;

/** Integer division truncating toward zero, no floats. */
export function idiv(a: number, b: number): number {
  return (a / b) | 0;
}

export function iabs(a: number): number {
  return a < 0 ? -a | 0 : a;
}

export function iclamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function isign(a: number): number {
  return a > 0 ? 1 : a < 0 ? -1 : 0;
}

/** xorshift32; state must never be 0. Returns new state. */
export function xorshift32(s: number): number {
  s ^= s << 13;
  s ^= s >>> 17;
  s ^= s << 5;
  return s | 0;
}

/** FNV-1a over an Int32Array, byte-wise, little-endian. Returns u32. */
export function fnv1a(arr: Int32Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]!;
    h = imul(h ^ (v & 0xff), 0x01000193);
    h = imul(h ^ ((v >>> 8) & 0xff), 0x01000193);
    h = imul(h ^ ((v >>> 16) & 0xff), 0x01000193);
    h = imul(h ^ ((v >>> 24) & 0xff), 0x01000193);
  }
  return h >>> 0;
}
