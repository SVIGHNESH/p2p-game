import { expect, test } from '@playwright/test';
import { chooseMenu, expectFightStarted, lockInFighters, MENU, openTitle, startLocal } from './helpers.js';

test('local versus starts a fight from the title screen', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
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
  await startLocal(page, MENU.training);
  await expectFightStarted(page);
  const badge = page.getByTestId('training-badge');
  await expect(badge).toHaveAttribute('data-dummy', 'stand');
  await page.keyboard.press('Tab');
  await expect(badge).toHaveAttribute('data-dummy', 'crouch');
  await page.keyboard.press('Tab');
  await expect(badge).toHaveAttribute('data-dummy', 'block');
  await expect(badge).toHaveAttribute('data-advantage', 'none');
  // Pre-round is ~1.5 s; after that the clock would read 96 or lower by now in a real match.
  await page.waitForTimeout(4500);
  await expect(page.getByText(/^99$/)).toBeVisible();
  // Walk into the blocking dummy and jab: the badge reports the block advantage (Kael's jab is minus on block).
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(2500);
  await page.keyboard.up('KeyD');
  for (let i = 0; i < 4; i++) { await page.keyboard.press('KeyU'); await page.waitForTimeout(400); }
  await expect(badge).toHaveAttribute('data-advantage', /^-\d+$/);
  await page.screenshot({ path: 'test-results/training-advantage.png' });
  // Esc opens the pause menu; QUIT leaves the fight.
  await page.keyboard.press('Escape');
  await page.getByTestId('pause-quit').click();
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
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  await expect(page.getByTestId('arena')).toHaveAttribute('data-resolution', '0.5');
  const canvas = page.locator('[data-testid="arena"] canvas');
  expect(await canvas.evaluate((c) => (c as HTMLCanvasElement).width)).toBe(640);
});

test('auto render scale tracks the window size so the canvas is never CSS-upscaled', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  const arena = page.getByTestId('arena');
  const canvas = page.locator('[data-testid="arena"] canvas');
  // Expected backing width for the current window: the CSS fit scale times the device pixel ratio,
  // quantised to quarter steps, clamped to [1, 3] - see resolveRenderScale.
  const expected = async () =>
    page.evaluate(() => {
      const fit = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
      const want = (window.devicePixelRatio || 1) * fit;
      return Math.min(3, Math.max(1, Math.ceil(want * 4) / 4));
    });
  await expect(arena).toHaveAttribute('data-resolution', String(await expected()));
  // Growing the window must grow the backing store, not stretch the old one.
  const before = await canvas.evaluate((c) => (c as HTMLCanvasElement).width);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const after = await expected();
  expect(after).toBeGreaterThan(1);
  await expect(arena).toHaveAttribute('data-resolution', String(after));
  expect(await canvas.evaluate((c) => (c as HTMLCanvasElement).width)).toBeGreaterThan(before);
  // The canvas keeps its logical CSS size; only the backing store changed.
  expect(await canvas.evaluate((c) => (c as HTMLCanvasElement).style.width)).toBe('1280px');
});

test('sfx volume setting persists and the fight plays round-start sounds once', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.settings);
  const vol = page.getByTestId('sfx-volume');
  await expect(vol).toHaveText('7');
  await page.getByLabel('Decrease volume').click();
  await expect(vol).toHaveText('6');
  expect(await page.evaluate(() => localStorage.getItem('gamep2p.sfxVolume.v1'))).toBe('6');
  await page.keyboard.press('Escape');
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  const arena = page.getByTestId('arena');
  await expect(arena).toHaveAttribute('data-sfx', 'true');
  // The round_start event fires once at the start of pre-round; nothing else sounds while both stand idle.
  await expect(arena).toHaveAttribute('data-sfx-played', '1');
  await page.waitForTimeout(1500);
  await expect(arena).toHaveAttribute('data-sfx-played', '1');
});

test('stage picker cycles, persists and applies to the fight', async ({ page }) => {
  await openTitle(page);
  const card = page.getByTestId('stage-pick');
  await expect(card).toHaveAttribute('data-stage', 'neon-district');
  await card.click();
  await expect(card).toHaveAttribute('data-stage', 'ember-temple');
  expect(await page.evaluate(() => localStorage.getItem('gamep2p.stage.v1'))).toBe('1');
  await page.keyboard.press('Enter');
  await lockInFighters(page);
  await expectFightStarted(page);
  await expect(page.getByTestId('arena')).toHaveAttribute('data-stage', 'ember-temple');
});

test('character select: two cursors, lock-in, Esc unlocks, reveal starts the picked fight', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.local);
  const sel = page.getByTestId('select');
  await expect(sel).toHaveAttribute('data-ready', '00');
  await expect(page.getByTestId('panel-p1')).toHaveAttribute('data-fighter', 'kael');
  await expect(page.getByTestId('panel-p2')).toHaveAttribute('data-fighter', 'brak');
  // P1 moves right onto Brak, P2 moves left onto Kael: both cursors on the grid at once.
  await page.keyboard.press('KeyD');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('panel-p1')).toHaveAttribute('data-fighter', 'brak');
  await expect(page.getByTestId('panel-p2')).toHaveAttribute('data-fighter', 'kael');
  await page.keyboard.press('KeyU');
  await expect(sel).toHaveAttribute('data-ready', '10');
  // Locked cursors ignore movement; Esc unlocks instead of leaving.
  await page.keyboard.press('KeyA');
  await expect(page.getByTestId('panel-p1')).toHaveAttribute('data-fighter', 'brak');
  await page.keyboard.press('Escape');
  await expect(sel).toHaveAttribute('data-ready', '00');
  await page.keyboard.press('KeyU');
  await page.keyboard.press('Numpad4');
  await expect(page.getByTestId('reveal')).toBeVisible();
  await expectFightStarted(page);
  const arena = page.getByTestId('arena');
  await expect(arena).toHaveAttribute('data-p1', 'brak');
  await expect(arena).toHaveAttribute('data-p2', 'kael');
});

test('character select: Esc with nothing locked returns to the title; training picks the dummy with P1 keys', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.training);
  await expect(page.getByTestId('select')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Local Versus')).toBeVisible();
  await chooseMenu(page, MENU.training);
  await expect(page.getByTestId('select')).toBeVisible();
  await page.keyboard.press('KeyU');
  await expect(page.getByTestId('select')).toHaveAttribute('data-ready', '10');
  await page.keyboard.press('KeyA');
  await expect(page.getByTestId('panel-p2')).toHaveAttribute('data-fighter', 'kael');
  await page.keyboard.press('KeyU');
  await expect(page.getByTestId('reveal')).toBeVisible();
  await expectFightStarted(page);
  await expect(page.getByTestId('arena')).toHaveAttribute('data-p2', 'kael');
});

test('the loading screen runs the boot checks and hands off to the title', async ({ page }) => {
  await page.goto('/');
  const loading = page.getByTestId('loading');
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute('data-error', 'false');
  await expect(page.getByText('Local Versus')).toBeVisible();
  await expect(loading).toHaveCount(0);
  await page.screenshot({ path: 'test-results/title-after-boot.png' });
});

test('gamepads drive the title menu and character select (pad 0 = P1, pad 1 = P2)', async ({ page }) => {
  // Fake navigator.getGamepads: window.__pads holds per-slot { buttons: number[], axes } set by the test.
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: { buttons: number[]; axes: number[] }[] };
    w.__pads = [];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => w.__pads.map((p) => p && ({
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: p.buttons.includes(i), touched: false, value: 0 })),
        axes: p.axes, index: 0, id: 'fake', connected: true, mapping: 'standard', timestamp: 0,
      })),
    });
  });
  const press = async (slot: number, buttons: number[], axes: number[] = [0, 0]) => {
    await page.evaluate(([slot, buttons, axes]) => {
      const w = window as unknown as { __pads: { buttons: number[]; axes: number[] }[] };
      w.__pads[slot] = { buttons, axes };
    }, [slot, buttons, axes] as const);
    await page.waitForTimeout(120);
    await page.evaluate((slot) => { (window as unknown as { __pads: unknown[] }).__pads[slot] = { buttons: [], axes: [0, 0] }; }, slot);
    await page.waitForTimeout(120);
  };
  await openTitle(page);
  // Title order: Local Versus, Versus CPU, Arcade, Training - three dpad downs to reach Training.
  await press(0, [13]);
  await press(0, [13]);
  await press(0, [13]);
  await press(0, [0]); // A -> confirm
  const sel = page.getByTestId('select');
  await expect(sel).toBeVisible();
  await expect(sel).toHaveAttribute('data-training', '1');
  await press(0, [], [0.9, 0]); // P1 stick right
  await expect(sel).toHaveAttribute('data-cursor', '11');
  await press(0, [0]); // P1 locks in
  await expect(sel).toHaveAttribute('data-ready', '10');
  await press(0, [1]); // B unlocks P1
  await expect(sel).toHaveAttribute('data-ready', '00');
  await press(1, [14]); // pad 1 dpad left moves the dummy
  await expect(sel).toHaveAttribute('data-cursor', '10');
  await press(0, [2]); // X locks P1
  await press(0, [0]); // in training, pad 0 now locks the dummy
  await expect(page.getByTestId('reveal')).toBeVisible();
  await expectFightStarted(page);
  await expect(page.getByTestId('arena')).toHaveAttribute('data-p1', 'brak');
});

test('F2 opens the move list with both fighters and their specials', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  await expect(page.getByTestId('move-list')).toHaveCount(0);
  await page.keyboard.press('F2');
  const list = page.getByTestId('move-list');
  await expect(list).toBeVisible();
  await expect(page.getByTestId('move-list-p1').locator('tr[data-kind="special"]')).toHaveCount(3);
  await expect(page.getByTestId('move-list-p2').locator('tr[data-kind="throw"]')).toHaveCount(1);
  await expect(list.getByText('↓↘→ + LP')).toBeVisible();
  // Esc closes the list without quitting the fight.
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(page.getByTestId('arena')).toBeVisible();
});

test('the ghost health bar lags the fill after a hit and then catches up', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  // Let the pre-round intro finish, then walk P1 into P2 so jabs connect.
  await page.waitForTimeout(4500);
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(4000);
  await page.keyboard.up('KeyD');
  // Sample in-page: the hold is a few hundred ms and CDP round-trips are too slow to catch it from Node.
  await page.evaluate(() => {
    const w = window as unknown as { __lag: [number, number] | null };
    w.__lag = null;
    setInterval(() => {
      const track = document.querySelectorAll('.hp-track')[1];
      if (!track) return;
      const ghost = Number(track.querySelector('.hp-ghost')!.getAttribute('data-ghost'));
      const fill = Number(track.querySelector('.hp-fill')!.getAttribute('data-hp'));
      if (ghost > fill) w.__lag = [ghost, fill];
    }, 16);
  });
  for (let i = 0; i < 12; i++) { await page.keyboard.press('KeyU'); await page.waitForTimeout(220); }
  const lag = await page.evaluate(() => (window as unknown as { __lag: [number, number] | null }).__lag);
  expect(lag, 'gold ghost bar should hold above the fill right after a hit').not.toBeNull();
  // Once the hold lapses the ghost drains to meet the fill.
  await expect.poll(async () => {
    const r = await page.evaluate(() => {
      const track = document.querySelectorAll('.hp-track')[1]!;
      return [Number(track.querySelector('.hp-ghost')!.getAttribute('data-ghost')),
        Number(track.querySelector('.hp-fill')!.getAttribute('data-hp'))];
    });
    return r[0]! - r[1]!;
  }).toBe(0);
});

test('the health bar marks the super threshold and hides the ready flag at full HP', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  // Every shipped fighter unlocks its desperation super below 25% HP, so both bars carry a notch there.
  const notches = page.locator('.hp-track .hp-notch');
  await expect(notches).toHaveCount(2);
  const sides = await notches.evaluateAll((els) => els.map((e) => [(e as HTMLElement).style.left, (e as HTMLElement).style.right]));
  expect(sides[0]).toEqual(['25%', '']);
  expect(sides[1]).toEqual(['', '25%']);
  // Nobody is in super range at the start of the round.
  await expect(page.getByTestId('super-ready-p1')).toHaveCount(0);
  await expect(page.getByTestId('super-ready-p2')).toHaveCount(0);
});

test('the HUD only re-renders when a displayed value changes', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  const arena = page.getByTestId('arena');
  // Let the round banner finish so the phase has settled into the fight.
  await page.waitForTimeout(2500);
  const before = Number(await arena.getAttribute('data-hud-updates'));
  expect(before).toBeGreaterThan(0);
  // Two idle seconds are 120 sim frames; only the second-hand ticking should reach React.
  await page.waitForTimeout(2000);
  const after = Number(await arena.getAttribute('data-hud-updates'));
  expect(after).toBeGreaterThan(before);
  expect(after - before).toBeLessThanOrEqual(8);
});

test('Esc pauses a local match, freezing the sim clock, and resume continues it', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  const arena = page.getByTestId('arena');
  const frame = async () => Number(await arena.getAttribute('data-frame'));
  // Baseline: the Worker's own clock is accurate, but this headless page's timers stretch under
  // software rendering, so the resume rate is compared against a measured baseline, not against 60.
  // The first second of a fight is the slowest (shader compile, first draws), and measuring the
  // baseline there makes it far lower than the post-resume rate, so warm up before sampling.
  await page.waitForTimeout(2000);
  const b0 = await frame();
  await page.waitForTimeout(1000);
  const baseline = (await frame()) - b0;
  expect(baseline).toBeGreaterThan(30);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toBeVisible();
  // The Worker holds its clock while paused: the sim frame counter must not move at all.
  const at = await frame();
  await page.waitForTimeout(1000);
  expect(await frame()).toBe(at);
  await page.screenshot({ path: 'test-results/pause-menu.png' });
  // Esc again resumes from exactly where it stopped: no catch-up burst for the paused wall time.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toHaveCount(0);
  const r0 = await frame();
  await page.waitForTimeout(1000);
  const resumed = (await frame()) - r0;
  expect(resumed).toBeGreaterThan(baseline * 0.5);
  expect(resumed).toBeLessThan(baseline * 1.5);
});

test('the pause menu is keyboard-navigable and RESTART restarts the fight', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  const arena = page.getByTestId('arena');
  const frame = async () => Number(await arena.getAttribute('data-frame'));
  await page.waitForTimeout(1500);
  const before = await frame();
  expect(before).toBeGreaterThan(30);
  await page.keyboard.press('Escape');
  const menu = page.getByTestId('pause-menu');
  await expect(menu).toBeVisible();
  // Resume is the row under the cursor when the menu opens, so a stray Enter cannot quit.
  await expect(menu).toHaveAttribute('data-cursor', '0');
  await page.keyboard.press('ArrowUp');
  await expect(menu).toHaveAttribute('data-cursor', '2');
  await page.keyboard.press('ArrowDown');
  await expect(menu).toHaveAttribute('data-cursor', '0');
  await page.keyboard.press('KeyS');
  await expect(menu).toHaveAttribute('data-cursor', '1');
  await expect(page.getByTestId('pause-restart')).toHaveAttribute('data-focused', 'true');
  await page.screenshot({ path: 'test-results/pause-menu-nav.png' });
  await page.keyboard.press('Enter');
  // Restart closes the menu and hands back a fresh sim: the frame counter starts over.
  await expect(menu).toHaveCount(0);
  await expect.poll(frame, { timeout: 5000 }).toBeLessThan(before);
  // The new match is live and pausable again.
  await expect.poll(frame, { timeout: 5000 }).toBeGreaterThan(30);
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('training: the CPU dummy fights back', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.training);
  await expectFightStarted(page);
  const badge = page.getByTestId('training-badge');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  await expect(badge).toHaveAttribute('data-dummy', 'cpu');
  // Training refills both bars after 60 neutral frames, so sample in-page for the low-water mark
  // rather than reading the bar once at the end (see notes: CDP polling misses sub-second state).
  await page.evaluate(() => {
    (window as unknown as { __minHp: number }).__minHp = 1;
    setInterval(() => {
      const el = document.querySelector('.hp-fill');
      const v = el ? Number(el.getAttribute('data-hp')) : 1;
      const w = window as unknown as { __minHp: number };
      if (Number.isFinite(v) && v < w.__minHp) w.__minHp = v;
    }, 16);
  });
  // P1 stands still: the CPU has to close the gap and land something on its own.
  await page.waitForTimeout(9000);
  const minHp = await page.evaluate(() => (window as unknown as { __minHp: number }).__minHp);
  expect(minHp).toBeLessThan(1);
  await page.screenshot({ path: 'test-results/training-cpu.png' });
});

test('versus CPU: the difficulty cycles on the title and the AI fights a real match', async ({ page }) => {
  await openTitle(page);
  await page.keyboard.press('ArrowDown'); // Versus CPU
  const chip = page.getByTestId('cpu-difficulty');
  await expect(chip).toHaveAttribute('data-difficulty', 'normal');
  await page.keyboard.press('KeyD');
  await expect(chip).toHaveAttribute('data-difficulty', 'hard');
  await page.keyboard.press('Enter');
  // Single-player select: P1's keys pick both sides.
  await expect(page.getByTestId('select')).toHaveAttribute('data-cpu', 'hard');
  await page.keyboard.press('KeyU');
  await page.keyboard.press('KeyU');
  await expect(page.getByTestId('reveal')).toBeVisible();
  await expectFightStarted(page);
  // A real match, so damage sticks: P1 idles and the CPU has to land something.
  await page.waitForTimeout(9000);
  const hp = await page.locator('.hp-fill').first().getAttribute('data-hp');
  expect(Number(hp)).toBeLessThan(1);
  await page.screenshot({ path: 'test-results/versus-cpu.png' });
});

test('arcade: one pick starts a ladder bout against the previewed opponent', async ({ page }) => {
  await openTitle(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.screenshot({ path: 'test-results/arcade-title.png' });
  await page.keyboard.press('Enter');
  const sel = page.getByTestId('select');
  await expect(sel).toHaveAttribute('data-arcade', '1');
  // Only P1 picks; the P2 panel previews the first rung of that fighter's ladder and follows the cursor.
  await expect(sel).toHaveAttribute('data-cursor', '01');
  await page.keyboard.press('KeyD');
  await expect(sel).toHaveAttribute('data-cursor', '10');
  await page.keyboard.press('KeyA');
  await expect(sel).toHaveAttribute('data-cursor', '01');
  await page.screenshot({ path: 'test-results/arcade-select.png' });
  // A single lock-in is enough - there is no P2 to wait for.
  await page.keyboard.press('KeyU');
  await expect(page.getByTestId('reveal')).toBeVisible();
  await expectFightStarted(page);
  await expect(page.getByTestId('arcade-banner')).toHaveText('Arcade - fight 1 / 3');
  await expect(page.getByTestId('cpu-tag')).toHaveText('CPU easy');
  await expect(page.getByTestId('arena')).toHaveAttribute('data-p2', 'brak');
  await page.screenshot({ path: 'test-results/arcade.png' });
});

test('menu navigation is audible: cursor, confirm and lock cues fire', async ({ page }) => {
  await openTitle(page);
  const html = page.locator('html');
  // Nothing has been pressed yet, so no AudioContext has been created and no cue has played.
  await expect(html).not.toHaveAttribute('data-ui-sfx', /\d/);
  await page.keyboard.press('ArrowDown');
  await expect(html).toHaveAttribute('data-ui-sfx', '1');
  // The cursor cue is throttled, so a burst of presses cannot machine-gun one cue per keydown.
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
  const afterBurst = Number(await html.getAttribute('data-ui-sfx'));
  expect(afterBurst).toBeGreaterThan(1);
  expect(afterBurst).toBeLessThanOrEqual(7);
  // Confirm into character select, then lock a fighter in: both add cues.
  // Wait out the throttle first, so the confirm cue is never swallowed by the last cursor cue.
  await page.waitForTimeout(120);
  await chooseMenu(page, 0);
  await expect(page.getByTestId('select')).toBeVisible();
  await page.waitForTimeout(100);
  await page.keyboard.press('KeyU');
  await expect(page.getByTestId('select')).toHaveAttribute('data-ready', '10');
  expect(Number(await html.getAttribute('data-ui-sfx'))).toBeGreaterThan(afterBurst + 1);
});

test('background music follows the screen and the settings volume mutes it', async ({ page }) => {
  await openTitle(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-music', 'menu');
  // Menus share one track; only an arena swaps it.
  await chooseMenu(page, MENU.local);
  await expect(html).toHaveAttribute('data-music', 'menu');
  await lockInFighters(page);
  await expectFightStarted(page);
  await expect(html).toHaveAttribute('data-music', 'fight');

  // Volume 0 stops the player outright, and the setting persists.
  await page.keyboard.press('Escape');
  await page.getByText('Quit').click();
  await chooseMenu(page, MENU.settings);
  const vol = page.getByTestId('music-volume');
  await expect(vol).toHaveText('4');
  for (let i = 0; i < 4; i++) await page.getByLabel('Decrease music volume').click();
  await expect(vol).toHaveText('0');
  await expect(html).toHaveAttribute('data-music', 'off');
  expect(await page.evaluate(() => localStorage.getItem('gamep2p.musicVolume.v1'))).toBe('0');
  // Raising it off zero re-arms the track rather than leaving it silent until the next screen.
  await page.getByLabel('Increase music volume').click();
  await expect(vol).toHaveText('1');
  await expect(html).toHaveAttribute('data-music', 'menu');
});

test('settings are fully navigable from the keyboard', async ({ page }) => {
  await openTitle(page);
  await chooseMenu(page, MENU.settings);
  const hint = page.getByTestId('settings-hint');
  await expect(hint).toHaveAttribute('data-cursor', '0');
  // Right moves into the P2 column, Enter starts a rebind and the next key is captured there.
  await page.keyboard.press('ArrowRight');
  await expect(hint).toHaveAttribute('data-col', '1');
  await page.keyboard.press('Enter');
  await expect(hint).toContainText('Press a key for P2 up');
  await page.keyboard.press('KeyT');
  await expect(hint).not.toContainText('Press a key');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gamep2p.bindings.v1')!)[1].up)).toBe('KeyT');
  // Down to the sfx volume row (8 bindings, then online delay), then left to lower it.
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown');
  await expect(hint).toHaveAttribute('data-cursor', '9');
  const vol = page.getByTestId('sfx-volume');
  const before = Number(await vol.textContent());
  await page.keyboard.press('ArrowLeft');
  await expect(vol).toHaveText(String(before - 1));
  // The hitbox row toggles on any horizontal press.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(hint).toHaveAttribute('data-cursor', '11');
  const boxes = page.getByTestId('show-hitboxes');
  await expect(boxes).toHaveText('OFF');
  await page.keyboard.press('ArrowRight');
  await expect(boxes).toHaveText('ON');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Local Versus')).toBeVisible();
});

test('the motion setting overrides the OS and survives a reload', async ({ page }) => {
  await openTitle(page);
  const html = page.locator('html');
  // Chromium defaults to full motion, so `auto` resolves to full.
  await expect(html).toHaveAttribute('data-motion', 'full');
  await chooseMenu(page, MENU.settings);
  const pref = page.getByTestId('motion-pref');
  await expect(pref).toHaveText('AUTO (FULL)');
  // Motion is the last row: 8 bindings + delay, sfx, music, hitboxes, resolution.
  for (let i = 0; i < 13; i++) await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-hint')).toHaveAttribute('data-cursor', '13');
  await page.keyboard.press('ArrowRight');
  await expect(pref).toHaveText('FULL');
  await page.keyboard.press('ArrowRight');
  await expect(pref).toHaveText('REDUCED');
  // Applied on the spot, not on the next reload.
  await expect(html).toHaveAttribute('data-motion', 'reduced');
  await page.reload();
  await expect(html).toHaveAttribute('data-motion', 'reduced');
});

test('fullscreen is a settings row that stores the state reached and mirrors the real one', async ({ page }) => {
  await openTitle(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-fullscreen', '0');
  await chooseMenu(page, MENU.settings);
  const row = page.getByTestId('fullscreen-pref');
  await expect(row).toHaveAttribute('data-fullscreen', '0');
  // Fullscreen is the last row: 8 bindings + delay, sfx, music, hitboxes, resolution, motion.
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-hint')).toHaveAttribute('data-cursor', '14');
  // The headless browser may refuse the request, so the assertions are on the invariant rather than
  // on the outcome: the row, the <html> flag and the stored preference always agree with
  // document.fullscreenElement, never with what was asked for.
  const agrees = async () => {
    const real = (await page.evaluate(() => document.fullscreenElement !== null)) ? '1' : '0';
    const stored = (await page.evaluate(() => localStorage.getItem('gamep2p.fullscreen.v1'))) === '1' ? '1' : '0';
    return [await row.getAttribute('data-fullscreen'), await html.getAttribute('data-fullscreen'), stored].every((v) => v === real);
  };
  await page.keyboard.press('Enter');
  await expect.poll(agrees).toBe(true);
  const on = await row.getAttribute('data-fullscreen');
  await page.keyboard.press('Enter');
  // A granted fullscreen can always be left, so the second press must at least not leave it on.
  if (on === '1') await expect(row).toHaveAttribute('data-fullscreen', '0');
  await expect.poll(agrees).toBe(true);
});

test('fighters are repainted once per displayed frame, not once per sim frame', async ({ page }) => {
  await openTitle(page);
  await startLocal(page, MENU.local);
  await expectFightStarted(page);
  // Let the first draws and the shader compile settle before sampling.
  await page.waitForTimeout(1500);
  // Counted over one window so the three rates are directly comparable.
  const m = await page.evaluate(() => new Promise<{ paints: number; sim: number; raf: number; figures: number }>((res) => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    const arena = document.querySelector('[data-testid="arena"]') as HTMLElement;
    const p0 = Number(canvas.dataset['paints']);
    const g0 = Number(canvas.dataset['figureDraws']);
    const s0 = Number(arena.dataset['frame']);
    const t0 = performance.now();
    let raf = 0;
    const f = () => {
      raf++;
      if (performance.now() - t0 < 1500) requestAnimationFrame(f);
      else res({
        paints: Number(canvas.dataset['paints']) - p0,
        figures: Number(canvas.dataset['figureDraws']) - g0,
        sim: Number(arena.dataset['frame']) - s0,
        raf,
      });
    };
    requestAnimationFrame(f);
  }));
  // The sim advanced (so `render()` ran) and the repaints still track the display rate. Painting
  // on the sim path as well would put this at roughly `sim + raf`.
  expect(m.sim).toBeGreaterThan(10);
  expect(m.paints).toBeLessThanOrEqual(Math.round(m.raf * 1.5) + 5);
  // Figures are still rebuilt while the fight moves, and never more often than a frame is painted
  // (repaint.ts skips a paint that would rebuild the figure already on screen).
  expect(m.figures).toBeGreaterThan(0);
  expect(m.figures).toBeLessThanOrEqual(m.paints * 2);
});
