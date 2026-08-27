import { expect, test } from '@playwright/test';
import { chooseMenu, expectFightStarted, MENU, openTitle } from './helpers.js';

test('local versus starts a fight from the title screen', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.local);
  await expectFightStarted(page);
  // Hitboxes are off outside training by default; F1 toggles and persists the choice.
  const arena = page.getByTestId('arena');
  await expect(arena).toHaveAttribute('data-boxes', 'false');
  await page.keyboard.press('F1');
  await expect(arena).toHaveAttribute('data-boxes', 'true');
  expect(await page.evaluate(() => localStorage.getItem('gamep2p.showHitboxes.v1'))).toBe('1');
});

test('training mode starts and Esc returns to the title', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.training);
  await expectFightStarted(page);
  const badge = page.getByTestId('training-badge');
  await expect(badge).toHaveAttribute('data-dummy', 'stand');
  await page.keyboard.press('Tab');
  await expect(badge).toHaveAttribute('data-dummy', 'crouch');
  await page.keyboard.press('Tab');
  await expect(badge).toHaveAttribute('data-dummy', 'block');
  // Pre-round is ~1.5 s; after that the clock would read 96 or lower by now in a real match.
  await page.waitForTimeout(4500);
  await expect(page.getByText(/^99$/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Local Versus')).toBeVisible();
});

test('render scale setting applies to the next fight', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.settings);
  const scale = page.getByTestId('render-scale');
  await expect(scale).toHaveText('AUTO');
  await page.getByLabel('Increase render scale').click();
  await expect(scale).toHaveText('50%');
  expect(await page.evaluate(() => localStorage.getItem('gamep2p.renderScale.v1'))).toBe('0.5');
  await page.keyboard.press('Escape');
  await openTitle(page);
  await chooseMenu(page, MENU.local);
  await expectFightStarted(page);
  await expect(page.getByTestId('arena')).toHaveAttribute('data-resolution', '0.5');
  const canvas = page.locator('[data-testid="arena"] canvas');
  expect(await canvas.evaluate((c) => (c as HTMLCanvasElement).width)).toBe(640);
});
