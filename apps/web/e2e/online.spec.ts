import { expect, test } from '@playwright/test';
import { chooseMenu, expectFightStarted, MENU, openTitle } from './helpers.js';

/**
 * SPEC 8: two contexts, create/join a room, the DataChannel connects via host candidates only
 * (the server has no TURN configured, and loopback ICE needs no STUN), and the round starts on both peers.
 */
test('two peers create/join a room and start a match in lockstep', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctxA = await browser.newContext();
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

  // SPEC 5.1.1: both Chromium and Firefox transfer the game channel into the Worker (no main-thread
  // bridge), and both peers keep stepping in lockstep over it.
  for (const page of [a, b]) {
    const badge = page.getByTestId('net-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-bridged', 'false');
  }
  const timerOf = (page: typeof a) => page.getByText(/^\d\d$/).first().innerText();
  const before = await Promise.all([timerOf(a), timerOf(b)]);
  await expect.poll(() => timerOf(a), { timeout: 20_000 }).not.toBe(before[0]);
  await expect.poll(() => timerOf(b), { timeout: 20_000 }).not.toBe(before[1]);

  // SPEC 5.1.1: B forfeits (Esc, FORFEIT) - FORFEIT goes over the lobby channel, so A wins with the
  // connection intact and both Results screens still offer a rematch.
  await b.keyboard.press('Escape');
  await b.getByRole('button', { name: /^forfeit$/i }).click();
  await expect(b.getByText('you forfeited')).toBeVisible({ timeout: 10_000 });
  await expect(a.getByText('opponent forfeited')).toBeVisible({ timeout: 10_000 });
  await expect(a.getByText(/^kael$/i).first()).toBeVisible(); // A (P1, Kael) is the winner

  // Both vote; P1 issues START with a fresh seed and both re-enter the fight in lockstep.
  await a.getByText('Rematch', { exact: true }).click();
  await expect(a.getByTestId('rematch-status')).toHaveText(/waiting for opponent/i);
  await expect(b.getByTestId('rematch-status')).toHaveText(/opponent wants a rematch/i);
  await b.getByText('Rematch', { exact: true }).click();
  await Promise.all([expectFightStarted(a), expectFightStarted(b)]);
  for (const page of [a, b]) await expect(page.getByTestId('net-badge')).toHaveAttribute('data-bridged', 'false');
  const again = await Promise.all([timerOf(a), timerOf(b)]);
  await expect.poll(() => timerOf(a), { timeout: 20_000 }).not.toBe(again[0]);
  await expect.poll(() => timerOf(b), { timeout: 20_000 }).not.toBe(again[1]);

  // Back to title from Results sends BYE: the peer sees 'Opponent left' and loses the Rematch option.
  await a.keyboard.press('Escape');
  await a.getByRole('button', { name: /^forfeit$/i }).click();
  await expect(b.getByText('opponent forfeited')).toBeVisible({ timeout: 10_000 });
  await a.getByText('Back to title', { exact: true }).click();
  await expect(b.getByTestId('rematch-status')).toHaveText(/opponent left/i, { timeout: 10_000 });
  await expect(b.getByText('Rematch', { exact: true })).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
});


/**
 * SPEC 5.1.1 fallback: `&bridge=1` forces B onto the main-thread bridge (what Safari gets when the Worker
 * transfer is refused). A bridged peer and an unbridged peer must still run the same match in lockstep.
 */
test('a main-thread-bridged peer plays in lockstep with a worker-owned peer', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await openTitle(a);
  await chooseMenu(a, MENU.online);
  await a.getByRole('button', { name: /create room/i }).click();
  await expect(a.getByText('You are P1')).toBeVisible();
  const invite = await a.evaluate(() => location.href);

  await b.goto(`${invite}&bridge=1`);
  await expect(b.getByText('You are P2')).toBeVisible();
  await expect(a.getByText('Connected', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(b.getByText('Connected', { exact: true })).toBeVisible({ timeout: 60_000 });
  await a.getByRole('button', { name: /^ready$/i }).click();
  await b.getByRole('button', { name: /^ready$/i }).click();
  await Promise.all([expectFightStarted(a), expectFightStarted(b)]);

  await expect(a.getByTestId('net-badge')).toHaveAttribute('data-bridged', 'false');
  await expect(b.getByTestId('net-badge')).toHaveAttribute('data-bridged', 'true');
  await expect(b.getByTestId('net-badge')).toContainText(/bridged/i);

  const timerOf = (page: typeof a) => page.getByText(/^\d\d$/).first().innerText();
  const before = await Promise.all([timerOf(a), timerOf(b)]);
  await expect.poll(() => timerOf(a), { timeout: 20_000 }).not.toBe(before[0]);
  await expect.poll(() => timerOf(b), { timeout: 20_000 }).not.toBe(before[1]);
  // Neither side stalls: no 'waiting for opponent' / 'connection lost' on the bridged peer.
  await expect(b.getByTestId('net-badge')).not.toContainText(/waiting|lost/i);

  // Forfeit from the bridged side still goes over the lobby channel and ends both cleanly.
  await b.keyboard.press('Escape');
  await b.getByRole('button', { name: /^forfeit$/i }).click();
  await expect(b.getByText('you forfeited')).toBeVisible({ timeout: 10_000 });
  await expect(a.getByText('opponent forfeited')).toBeVisible({ timeout: 10_000 });

  await ctxA.close();
  await ctxB.close();
});
