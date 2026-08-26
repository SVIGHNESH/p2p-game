import { expect, test } from '@playwright/test';
import { chooseMenu, MENU, openTitle, syntheticReplay } from './helpers.js';

async function openReplay(page: import('@playwright/test').Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await openTitle(page);
  const chooser = page.waitForEvent('filechooser');
  await chooseMenu(page, MENU.replay);
  await (await chooser).setFiles(file);
}

test('a replay file plays back with pause and step controls', async ({ page }) => {
  const total = 600;
  await openReplay(page, { name: 'kael-vs-brak.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(syntheticReplay(total))) });
  const badge = page.getByTestId('replay-badge');
  await expect(badge).toBeVisible();
  await expect(badge).toContainText(`/ ${total}`);

  // Pause: the frame counter must hold.
  await page.keyboard.press('Space');
  await expect(badge).toHaveAttribute('data-paused', 'true');
  await page.waitForTimeout(400);
  const frameOf = async () => Number((await badge.innerText()).match(/(\d+)\s*\/\s*\d+/)?.[1] ?? NaN);
  const held = await frameOf();
  await page.waitForTimeout(500);
  expect(await frameOf()).toBe(held);

  // Single-frame step advances exactly one frame while paused.
  await page.keyboard.press('ArrowRight');
  await expect.poll(frameOf).toBe(held + 1);

  // Step back one frame, then seek 5 s forward / back and restart.
  await page.keyboard.press('ArrowLeft');
  await expect.poll(frameOf).toBe(held);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(frameOf).toBe(held + 300);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(frameOf).toBe(held);
  await page.keyboard.press('Home');
  await expect.poll(frameOf).toBe(0);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(frameOf).toBe(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(frameOf).toBe(total);

  // Speed ladder is reflected on the badge; resume plays on.
  await page.keyboard.press('Home');
  await expect.poll(frameOf).toBe(0);
  await page.keyboard.press('BracketRight');
  await expect(badge).toHaveAttribute('data-speed', '2');
  await page.keyboard.press('Space');
  await expect(badge).toHaveAttribute('data-paused', 'false');
  await expect.poll(frameOf).toBeGreaterThan(30);
});

test('a malformed replay file is rejected with a readable error', async ({ page }) => {
  await openReplay(page, { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByTestId('replay-error')).toContainText(/JSON/i);
  await expect(page.getByText('Local Versus')).toBeVisible();
});
