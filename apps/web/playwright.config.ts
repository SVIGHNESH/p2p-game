import { defineConfig, devices } from '@playwright/test';

/**
 * E2E harness (SPEC 8): the built web bundle is served by the built signaling server on one origin,
 * so local versus, replay playback and a two-context online match all run without a proxy.
 * Set PLAYWRIGHT_CHROMIUM to drive a system Chromium instead of the downloaded one.
 *
 * Projects: 'chromium' runs every spec; 'firefox' runs only the online spec to prove the WebRTC
 * path (loopback ICE, negotiated game channel, Worker transfer) on a second engine (SPEC 5.1.1).
 * Select one with `pnpm e2e --project=firefox`.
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
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          ...(chromium ? { executablePath: chromium } : {}),
          args: ['--use-gl=swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
        },
      },
    },
    {
      name: 'firefox',
      testMatch: /online\.spec\.ts/,
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          firefoxUserPrefs: {
            // Loopback ICE without mDNS obfuscation so host candidates pair on one machine.
            'media.peerconnection.ice.obfuscate_host_addresses': false,
            'media.peerconnection.ice.loopback': true,
          },
        },
      },
    },
  ],
  webServer: {
    command: `PORT=${port} ALLOWED_ORIGINS=http://localhost:${port} STATIC_DIR=../web/dist node ../server/dist/index.js`,
    url: `http://localhost:${port}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
