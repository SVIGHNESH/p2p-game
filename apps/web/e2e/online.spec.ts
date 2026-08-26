import { expect, test } from '@playwright/test';
import { chooseMenu, expectFightStarted, MENU, openTitle } from './helpers.js';

/**
 * SPEC 8: two contexts, create/join a room, the DataChannel connects via host candidates only
 * (the server has no TURN configured, and loopback ICE needs no STUN), and the round starts on both peers.
 */
test('two peers create/join a room and start a match in lockstep', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctxA = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await openTitle(a);
  await chooseMenu(a, MENU.online);
  await a.getByRole('button', { name: /create room/i }).click();
  await expect(a.getByText('Waiting for opponent')).toBeVisible();
  await expect(a.getByText('You are P1')).toBeVisible();
  const invite = await a.evaluate(() => location.href);
  expect(invite).toMatch(/#room=[A-Z0-9]+&token=/);

  // The invite link lands B straight in the lobby.
  await b.goto(invite);
  await expect(b.getByText('You are P2')).toBeVisible();
  await expect(a.getByText('Connected', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(b.getByText('Connected', { exact: true })).toBeVisible({ timeout: 60_000 });

  await b.getByRole('button', { name: /^brak$/i }).click();
  await expect(a.getByText(/^brak$/i).last()).toBeVisible();
  await a.getByRole('button', { name: /^ready$/i }).click();
  await b.getByRole('button', { name: /^ready$/i }).click();

  await Promise.all([expectFightStarted(a), expectFightStarted(b)]);
  await expect(a.getByText(/^kael$/i).first()).toBeVisible();
  await expect(b.getByText(/^brak$/i).first()).toBeVisible();

  // SPEC 5.1: on Chromium the game channel is transferred into the Worker (no main-thread bridge),
  // and both peers keep stepping in lockstep over it.
  for (const page of [a, b]) {
    const badge = page.getByTestId('net-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-bridged', 'false');
  }
  const timerOf = (page: typeof a) => page.getByText(/^\d\d$/).first().innerText();
  const before = await Promise.all([timerOf(a), timerOf(b)]);
  await expect.poll(() => timerOf(a), { timeout: 20_000 }).not.toBe(before[0]);
  await expect.poll(() => timerOf(b), { timeout: 20_000 }).not.toBe(before[1]);

  await ctxA.close();
  await ctxB.close();
});

