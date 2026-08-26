import { expect, test } from '@playwright/test';
import { chooseMenu, expectFightStarted, MENU, openTitle } from './helpers.js';

test('local versus starts a fight from the title screen', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.local);
  await expectFightStarted(page);
});

test('training mode starts and Esc returns to the title', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.training);
  await expectFightStarted(page);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Local Versus')).toBeVisible();
});
