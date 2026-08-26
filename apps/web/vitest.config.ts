import { defineConfig } from 'vitest/config';

// Playwright specs live in e2e/ and run via `pnpm e2e`, not vitest.
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
