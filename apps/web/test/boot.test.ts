import { describe, expect, it } from 'vitest';
import { fontsStep, gpuStep, runBoot, withTimeout, type BootStatus } from '../src/boot.js';

describe('boot', () => {
  it('reports progress per step and keeps the first error', async () => {
    const seen: BootStatus[] = [];
    const final = await runBoot([
      { id: 'fonts', label: 'Fonts', run: async () => null },
      { id: 'gpu', label: 'Renderer', run: async () => 'no gl' },
      { id: 'worker', label: 'Simulation', run: async () => 'also bad' },
    ], (s) => seen.push(s));
    expect(final).toEqual({ done: 3, total: 3, current: null, error: 'no gl' });
    expect(seen.map((s) => `${s.done}/${s.current}`)).toEqual(['0/Fonts', '1/Fonts', '1/Renderer', '2/Renderer', '2/Simulation', '3/Simulation', '3/null']);
  });
  it('withTimeout falls back instead of hanging or rejecting', async () => {
    expect(await withTimeout(new Promise(() => {}), 5, 'late')).toBe('late');
    expect(await withTimeout(Promise.reject(new Error('x')), 5, 'bad')).toBe('bad');
    expect(await withTimeout(Promise.resolve('ok'), 5, 'late')).toBe('ok');
  });
  it('fonts never fail the boot, gpu does when no context exists', async () => {
    expect(await fontsStep({ load: () => Promise.reject(new Error('offline')) }).run()).toBeNull();
    expect(await fontsStep(undefined).run()).toBeNull();
    expect(await gpuStep(() => null).run()).toMatch(/WebGL/);
    expect(await gpuStep(() => ({})).run()).toBeNull();
    expect(await gpuStep(() => { throw new Error('boom'); }).run()).toMatch(/boom/);
  });
});
