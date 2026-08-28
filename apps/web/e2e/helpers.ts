import { expect, type Page } from '@playwright/test';

/** Title menu order (Title.tsx): Local Versus, Versus CPU, Arcade, Training, Play Online, Watch Replay, Settings. */
export const MENU = { local: 0, cpu: 1, arcade: 2, training: 3, online: 4, replay: 5, settings: 6 } as const;

export async function openTitle(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Local Versus')).toBeVisible();
}

/** Move the title cursor to `index` (item 0 is preselected) and press Enter. */
export async function chooseMenu(page: Page, index: number) {
  for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
}

/** Character select: lock both sides in with their attack keys and wait for the VS reveal to hand off. */
export async function lockInFighters(page: Page) {
  await expect(page.getByTestId('select')).toBeVisible();
  await page.keyboard.press('KeyU');
  await page.keyboard.press('Numpad4');
  await expect(page.getByTestId('reveal')).toBeVisible();
}

/** Title -> Local Versus / Training -> lock in the default fighters. */
export async function startLocal(page: Page, item: number) {
  await chooseMenu(page, item);
  await lockInFighters(page);
}

/** The fight HUD is up once the round timer (99 at round start) renders. */
export async function expectFightStarted(page: Page) {
  await expect(page.getByText('Round 1')).toBeVisible();
  await expect(page.getByText(/^\d\d$/).first()).toBeVisible();
}

/** Synthetic replay: P1 walks right and jabs on a cycle, P2 idles. */
export function syntheticReplay(frames: number) {
  const IN_RIGHT = 8, IN_LP = 16;
  const inputs: number[] = [];
  for (let f = 0; f < frames; f++) {
    const phase = f % 40;
    inputs.push(phase < 24 ? IN_RIGHT : phase === 30 ? IN_LP : 0, 0);
  }
  return { version: 1, seed: 0x1234abcd, characters: [0, 1], stage: 0, inputDelay: 0, inputs };
}
