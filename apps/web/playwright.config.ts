import { defineConfig } from '@playwright/test';

/**
 * E2E harness (SPEC 8): the built web bundle is served by the built signaling server on one origin,
 * so local versus, replay playback and a two-context online match all run without a proxy.
 * Set PLAYWRIGHT_CHROMIUM to drive a system Chromium instead of the downloaded one.
 */
const port = 4173;
const chromium = process.env.PLAYWRIGHT_CHROMIUM;

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1280, height: 720 },
    trace: 'retain-on-failure',
    launchOptions: {
      ...(chromium ? { executablePath: chromium } : {}),
      args: ['--use-gl=swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
    },
  },
  webServer: {
    command: `PORT=${port} ALLOWED_ORIGINS=http://localhost:${port} STATIC_DIR=../web/dist node ../server/dist/index.js`,
    url: `http://localhost:${port}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
