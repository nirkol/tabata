import { expect, test, type Page } from '@playwright/test';

/**
 * Records every beep the app schedules: wraps OscillatorNode.start so tests can
 * check timing and count beeps without listening to audio.
 */
async function instrumentAudio(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __beeps: { at: number; ctxNow: number }[] };
    w.__beeps = [];
    const origStart = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when?: number) {
      const ctx = this.context as AudioContext;
      w.__beeps.push({ at: when ?? 0, ctxNow: ctx.currentTime });
      return origStart.call(this, when);
    };
  });
}

async function fresh(page: Page, query = '') {
  await page.goto('/' + query);
  await page.evaluate(() => localStorage.clear());
  await page.goto('/' + query);
}

test('first launch shows the sample routine', async ({ page }) => {
  await fresh(page);
  await expect(page.getByTestId('brand')).toHaveText('yFit Workout Timer');
  await expect(page).toHaveTitle('yFit Workout Timer');
  await expect(page.getByTestId('routine-card')).toHaveCount(1);
  await expect(page.getByTestId('routine-name')).toHaveText('Classic Tabata');
  await expect(page.getByTestId('routine-stats').locator('.stat')).toHaveText(['Work0:20', 'Rest0:10', 'Rounds8', 'Cycles1', 'Total3:55']);
});

test('smoke: create a routine, run it, pause, resume and finish (speed flag)', async ({ page }) => {
  await instrumentAudio(page);
  await fresh(page, '?speed=20');

  // Create: default name, typed values and − / + buttons.
  await page.getByTestId('new-routine').click();
  await expect(page.getByTestId('name-input')).toHaveValue('Routine 1');
  await page.getByTestId('name-input').fill('Smoke');
  await page.getByTestId('workSec-input').fill('15');
  await page.getByTestId('workSec-input').press('Enter');
  await expect(page.getByTestId('workSec-input')).toHaveValue('0:15');
  await page.getByTestId('restSec-input').fill('0:05');
  await page.getByTestId('intervals-input').fill('3');
  await expect(page.getByTestId('setRestSec-input')).toBeDisabled();
  await page.getByTestId('sets-plus').click();
  await expect(page.getByTestId('sets-input')).toHaveValue('2');
  await expect(page.getByTestId('setRestSec-input')).toBeEnabled();
  await page.getByTestId('setRestSec-input').fill('20');
  // 5 + 2×(3×15 + 2×5) + 20 = 135 s
  await expect(page.getByTestId('total-preview')).toHaveText('Total: 2:15');
  await page.getByTestId('save').click();

  const card = page.getByTestId('routine-card').filter({ hasText: 'Smoke' });
  await expect(card).toHaveClass(/selected/);
  await expect(card.getByTestId('routine-stats').locator('.stat')).toHaveText(['Work0:15', 'Rest0:05', 'Rounds3', 'Cycles2', 'Rest between cycles0:20', 'Total2:15']);

  // Survives reload.
  await page.reload();
  await expect(page.getByTestId('routine-card').filter({ hasText: 'Smoke' })).toBeVisible();

  // Run.
  await page.getByTestId('routine-card').filter({ hasText: 'Smoke' }).getByTestId('start').click();
  await expect(page.getByTestId('run-screen')).toBeVisible();
  await expect(page.getByTestId('run-set-info')).toHaveText('1 of 2');
  await expect(page.getByTestId('run-phase')).toHaveText('WORK', { timeout: 5000 });
  await expect(page.getByTestId('run-intervals')).toHaveText('3 of 3');
  await expect(page.getByTestId('run-set-info')).toHaveText('1 of 2');
  await expect(page.getByTestId('run-set-remaining')).toHaveText(/^\d+:\d\d$/);

  // Pause: the display freezes.
  await page.keyboard.press('Space');
  await expect(page.getByTestId('pause')).toHaveText('▶ RESUME');
  const frozen = await page.getByTestId('run-digits').textContent();
  await page.waitForTimeout(1000); // = 20 s of run time at ×20
  await expect(page.getByTestId('run-digits')).toHaveText(frozen!);
  await expect(page).toHaveTitle(/\(paused\)/);

  // Resume and let it finish.
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('pause')).toHaveText('PAUSE');
  await expect(page.getByTestId('run-phase')).toHaveText('CYCLE REST', { timeout: 10000 });
  await expect(page.getByTestId('run-set-info')).toHaveText('1 of 2');
  await expect(page.getByTestId('run-set-info')).toHaveText('2 of 2', { timeout: 10000 });
  await expect(page.getByTestId('run-phase')).toHaveText('DONE', { timeout: 15000 });
  await expect(page.getByTestId('run-digits')).toHaveText('0:00');
  await expect(page).toHaveTitle('DONE – yFit Workout Timer');

  const beeps = await page.evaluate(() => (window as unknown as { __beeps: unknown[] }).__beeps.length);
  expect(beeps).toBeGreaterThan(0);

  // Start over runs the same routine again from Get Ready.
  await expect(page.getByTestId('start-over')).toBeVisible();
  await expect(page.getByTestId('pause')).toBeHidden();
  await page.getByTestId('start-over').click();
  await expect(page.getByTestId('run-phase')).toHaveText(/GET READY|WORK/);
  await expect(page.getByTestId('run-set-info')).toHaveText('1 of 2');
  await expect(page.getByTestId('start-over')).toBeHidden();
  await expect(page.getByTestId('pause')).toBeVisible();
  await expect(page.getByTestId('run-phase')).toHaveText('DONE', { timeout: 15000 });

  await page.getByTestId('stop').click();
  await expect(page.getByTestId('routine-list')).toBeVisible();
});

test('run screen: no set counter at the top, volume control works', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('start').click();
  await expect(page.locator('.run-top')).not.toContainText('Cycle');
  await expect(page.getByTestId('run-set-info')).toHaveText('1 of 1');
  // The info panel: Next, Rounds left, Cycle, Each round and Remaining.
  await expect(page.getByTestId('run-info').locator('.run-card-label')).toHaveText(['Next', 'Rounds left', 'Cycle', 'Each round', 'Remaining']);
  await expect(page.getByTestId('run-remaining')).toContainText('Cycle');
  await expect(page.getByTestId('run-remaining')).toContainText('Total');

  await expect(page.getByTestId('run-volume-value')).toHaveText('70%');
  await page.getByTestId('run-volume').fill('40');
  await expect(page.getByTestId('run-volume-value')).toHaveText('40%');
  // Mute, then turning the volume up unmutes.
  await page.getByTestId('run-mute').click();
  await expect(page.getByTestId('run-mute')).toHaveAttribute('aria-label', 'Unmute');
  await page.getByTestId('run-volume').fill('60');
  await expect(page.getByTestId('run-mute')).toHaveAttribute('aria-label', 'Mute');
  // Rest beeps have their own slider.
  await expect(page.getByTestId('run-volume-rest-value')).toHaveText('70%');
  await page.getByTestId('run-volume-rest').fill('25');
  await expect(page.getByTestId('run-volume-rest-value')).toHaveText('25%');
  await expect(page.getByTestId('run-volume-value')).toHaveText('60%');
  // The change is saved to Settings (pause first: a running routine can't be left).
  await page.getByTestId('pause').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('volume-input')).toHaveValue('60');
  await expect(page.getByTestId('restVolume-input')).toHaveValue('25');
});

test('settings: beep styles and hiding the remaining times', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('work-style')).toHaveValue('bell');
  await expect(page.getByTestId('rest-style')).toHaveValue('soft');
  await expect(page.getByTestId('work-style').locator('option')).toHaveText(['Classic beep', 'Soft beep', 'High beep', 'Low beep', 'Gym bell']);
  await page.getByTestId('work-style').selectOption('high');
  await page.getByTestId('rest-style').selectOption('low');
  await page.getByTestId('show-remaining').uncheck();

  await page.reload();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('work-style')).toHaveValue('high');
  await expect(page.getByTestId('rest-style')).toHaveValue('low');
  await expect(page.getByTestId('show-remaining')).not.toBeChecked();

  await page.getByTestId('nav-routines').click();
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-set-info')).toBeVisible();
  await expect(page.getByTestId('run-remaining')).toBeHidden();
  await expect(page.getByTestId('run-next')).toBeVisible();

  // Turning it back on shows them again.
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('show-remaining').check();
  await page.getByTestId('nav-routines').click();
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-remaining')).toBeVisible();
});

test('timeline shows the whole plan and moves with the workout', async ({ page }) => {
  await fresh(page, '?speed=10');
  await page.getByTestId('start').click();
  // Classic Tabata: Get Ready + 8 work + 7 rest = 16 segments.
  const plan = page.getByTestId('timeline').locator('.tl-plan .tl-seg');
  await expect(plan).toHaveCount(16);
  await expect(page.locator('.tl-plan .tl-work')).toHaveCount(8);
  await expect(page.locator('.tl-plan .tl-rest')).toHaveCount(8);
  const markerLeft = () => page.getByTestId('timeline-marker').evaluate((el) => parseFloat((el as HTMLElement).style.left));
  const first = await markerLeft();
  await page.waitForTimeout(1500);
  expect(await markerLeft()).toBeGreaterThan(first);
});

test('voice cues: "Start!" when work begins, "Ten!" 10 s before it ends; each can be turned off', async ({ page }) => {
  // Record speech instead of playing it.
  await page.addInitScript(() => {
    const w = window as unknown as { __spoken: string[] };
    w.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: { speak: (u: SpeechSynthesisUtterance) => w.__spoken.push(u.text), cancel: () => undefined },
    });
  });
  await fresh(page, '?speed=5');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    // G5 W20 R15 W20 → two work periods, one 15 s rest (no calls during rest).
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines: [{ id: 'x', name: 'Voice test', workSec: 20, restSec: 15, intervals: 2, sets: 1, setRestSec: 60, createdAt: now, updatedAt: now }] }));
  });
  await page.reload();
  const spoken = () => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.slice());
  const clear = () => page.evaluate(() => ((window as unknown as { __spoken: string[] }).__spoken.length = 0));
  const runToEnd = async () => {
    await page.getByTestId('nav-routines').click();
    await page.getByTestId('start').click();
    await expect(page.getByTestId('run-phase')).toHaveText('DONE', { timeout: 20000 });
    await page.getByTestId('stop').click();
  };

  await page.getByTestId('nav-settings').click();
  await page.getByTestId('praise-call').uncheck(); // this test is about Start / Ten only
  await expect(page.getByTestId('start-call')).toBeChecked();
  await expect(page.getByTestId('ten-call')).toBeChecked();
  await runToEnd();
  expect(await spoken()).toEqual(['Start!', 'Ten!', 'Start!', 'Ten!']);

  // "Ten!" off: only "Start!".
  await clear();
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('ten-call').uncheck();
  await runToEnd();
  expect(await spoken()).toEqual(['Start!', 'Start!']);

  // Both off: silence.
  await clear();
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('start-call').uncheck();
  await runToEnd();
  expect(await spoken()).toEqual([]);
});

test('encouragement is spoken at the end of each cycle, from the editable list', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __spoken: string[] };
    w.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: { speak: (u: SpeechSynthesisUtterance) => w.__spoken.push(u.text), cancel: () => undefined },
    });
  });
  await fresh(page, '?speed=10');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    // 2 cycles of one 10 s work: G5 W10 S20 W10 → cycle ends after the first work and at the end.
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines: [{ id: 'p', name: 'Praise test', workSec: 10, restSec: 5, intervals: 1, sets: 2, setRestSec: 20, createdAt: now, updatedAt: now }] }));
  });
  await page.reload();
  const spoken = () => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.slice());
  const praises = ['Great job!', 'You did it!', 'Well done!', 'Way to go!', "You're the best!", 'Wooow whooo!', 'That was great!', 'Why Fit rocks!', 'Be your best!', 'Make it happen!'];

  // Settings: the list is pre-filled; switch off the other voice cues to keep the log simple.
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('praise-call')).toBeChecked();
  await expect(page.getByTestId('praise-1')).toHaveValue('Great job!');
  await expect(page.getByTestId('praise-10')).toHaveValue('Make it happen!');
  await page.getByTestId('start-call').uncheck();
  await page.getByTestId('ten-call').uncheck();

  await page.getByTestId('nav-routines').click();
  await page.getByTestId('start').click();
  // During the Rest between cycles the statement is shown under the counter; hidden during work.
  await expect(page.getByTestId('run-phase')).toHaveText('CYCLE REST', { timeout: 10000 });
  await expect(page.getByTestId('run-praise')).toBeVisible();
  const shown = await page.getByTestId('run-praise').textContent();
  expect(praises.map((p) => p.replace('Why Fit', 'yFit'))).toContain(shown);
  await expect(page.getByTestId('run-phase')).toHaveText('WORK', { timeout: 10000 });
  await expect(page.getByTestId('run-praise')).toBeHidden();
  await expect(page.getByTestId('run-phase')).toHaveText('DONE', { timeout: 15000 });
  await expect.poll(spoken, { timeout: 5000 }).toHaveLength(2); // the last one comes after the finish bells
  await expect(page.getByTestId('run-praise')).toBeVisible();
  const said = await spoken();
  for (const text of said) expect(praises).toContain(text);
  expect(said[0]).not.toBe(said[1]); // never the same one twice in a row

  // Edit the list: only one statement left → that one is said.
  await page.getByTestId('stop').click();
  await page.getByTestId('nav-settings').click();
  for (let i = 1; i <= 10; i++) await page.getByTestId(`praise-${i}`).fill(i === 4 ? 'Crushed it!' : '');
  await page.reload();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('praise-4')).toHaveValue('Crushed it!');
  await page.evaluate(() => ((window as unknown as { __spoken: string[] }).__spoken.length = 0));
  await page.getByTestId('nav-routines').click();
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toHaveText('DONE', { timeout: 15000 });
  await expect.poll(spoken, { timeout: 5000 }).toEqual(['Crushed it!', 'Crushed it!']);
});

test('stop ends the routine right away, without a confirmation', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toHaveText('WORK', { timeout: 7000 });
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
  await expect(page.getByTestId('routine-list')).toBeVisible();
  await expect(page.getByTestId('nav-routines')).not.toHaveClass(/tab-paused/);
  // Esc does the same.
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-screen')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
  await expect(page.getByTestId('routine-list')).toBeVisible();
});

test('Hebrew routine names: right-to-left by default', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('new-routine').click();
  await expect(page.getByTestId('name-input')).toHaveAttribute('dir', 'rtl');
  await page.getByTestId('name-input').fill('אימון בוקר');
  await page.getByTestId('save').click();
  const card = page.getByTestId('routine-card').filter({ hasText: 'אימון בוקר' });
  await expect(card.getByTestId('routine-name')).toHaveAttribute('dir', 'auto');
  expect(await card.getByTestId('routine-name').evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
  // English names still read left-to-right.
  const english = page.getByTestId('routine-card').filter({ hasText: 'Classic Tabata' }).getByTestId('routine-name');
  expect(await english.evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
});

test('Instructions and About pages', async ({ page }) => {
  await fresh(page);
  // Icon-only tabs with accessible names and tooltips.
  await expect(page.getByTestId('nav-help')).toHaveText('Instructions');
  await expect(page.getByTestId('nav-about')).toHaveText('About');
  await page.getByTestId('nav-help').click();
  await expect(page.getByRole('heading', { name: 'Instructions' })).toBeVisible();
  await expect(page.locator('.help-section')).toHaveCount(9);
  await expect(page.locator('.help-screen')).toContainText('Continue class');
  await expect(page.locator('.help-screen')).toContainText('Rest between cycles');
  await page.getByTestId('nav-about').click();
  await expect(page.getByTestId('about-version')).toHaveText(/^Version \d+\.\d+\.\d+$/);
  await expect(page.getByTestId('about-credit')).toHaveText('Created by yFit · © 2026');
  await expect(page.locator('.about-icon')).toBeVisible();
  // Locked like the other tabs while editing a routine.
  await page.getByTestId('nav-routines').click();
  await page.getByTestId('new-routine').click();
  await expect(page.getByTestId('nav-help')).toBeDisabled();
  await expect(page.getByTestId('nav-about')).toBeDisabled();
});

test('editor can only be left with Save or Cancel', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('new-routine').click();
  await expect(page.getByTestId('nav-routines')).toBeDisabled();
  await expect(page.getByTestId('nav-settings')).toBeDisabled();
  await page.getByTestId('nav-settings').click({ force: true });
  await expect(page.getByTestId('save')).toBeVisible();
  await page.getByTestId('cancel').click();
  await expect(page.getByTestId('routine-list')).toBeVisible();
  await expect(page.getByTestId('nav-settings')).toBeEnabled();
  await page.getByTestId('edit').click();
  await expect(page.getByTestId('nav-routines')).toBeDisabled();
  await page.getByTestId('save').click();
  await expect(page.getByTestId('nav-routines')).toBeEnabled();
});

test('colors: work is green (the chosen work color), rest is always red', async ({ page }) => {
  await fresh(page, '?speed=5');
  await page.getByTestId('start').click();
  const red = 'rgb(255, 59, 48)';
  const green = 'rgb(48, 209, 88)';
  // Get Ready counts as rest: red.
  await expect(page.getByTestId('run-phase')).toHaveText('GET READY');
  await expect(page.getByTestId('run-digits')).toHaveCSS('color', red);
  await expect(page.getByTestId('run-progress')).toHaveCSS('background-color', red);
  // Work: green for the whole phase, including its last 5 seconds.
  await expect(page.getByTestId('run-phase')).toHaveText('WORK', { timeout: 7000 });
  await expect(page.getByTestId('run-digits')).toHaveCSS('color', green);
  await expect(page.getByTestId('run-progress')).toHaveCSS('background-color', green);
  await expect(page.getByTestId('run-screen')).toHaveClass(/warning/, { timeout: 7000 });
  await expect(page.getByTestId('run-digits')).toHaveCSS('color', green);
  // Rest: red.
  await expect(page.getByTestId('run-phase')).toHaveText('REST', { timeout: 7000 });
  await expect(page.getByTestId('run-digits')).toHaveCSS('color', red);
});

test('editor: validation, press-and-hold and typed values', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('new-routine').click();

  await page.getByTestId('restSec-input').fill('3:01');
  await expect(page.getByTestId('restSec-error')).toHaveText('Must be between 0:00 and 3:00');
  await expect(page.getByTestId('save')).toBeDisabled();
  await page.getByTestId('restSec-input').press('Escape');
  await expect(page.getByTestId('restSec-input')).toHaveValue('0:10');
  await expect(page.getByTestId('save')).toBeEnabled();

  await page.getByTestId('intervals-input').fill('21');
  await expect(page.getByTestId('intervals-error')).toHaveText('Must be between 1 and 20');
  await expect(page.getByTestId('save')).toBeDisabled();
  await page.getByTestId('intervals-input').fill('20');
  await expect(page.getByTestId('save')).toBeEnabled();

  // Press and hold + on Work (starts at 0:20).
  const plus = page.getByTestId('workSec-plus');
  await plus.hover();
  await page.mouse.down();
  await page.waitForTimeout(2600);
  await page.mouse.up();
  const value = await page.getByTestId('workSec-input').inputValue();
  const [m, s] = value.split(':').map(Number);
  expect(m * 60 + s).toBeGreaterThan(20 + 30); // many repeated steps, 5 s steps at the end

  // Minus is disabled at the minimum.
  await page.getByTestId('sets-input').fill('1');
  await expect(page.getByTestId('sets-minus')).toBeDisabled();

  await page.getByTestId('name-input').fill('');
  await expect(page.getByTestId('name-error')).toHaveText('Name is required');
  await expect(page.getByTestId('save')).toBeDisabled();
});

test('routines can be reordered by dragging the handle or with the keyboard', async ({ page }) => {
  await fresh(page);
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const routines = ['A', 'B', 'C', 'D'].map((n) => ({ id: n, name: `Routine ${n}`, workSec: 20, restSec: 10, intervals: 8, sets: 1, setRestSec: 60, createdAt: now, updatedAt: now }));
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines }));
    localStorage.setItem('tabata.v1.lastUsed', 'A');
  });
  await page.reload();
  const names = () => page.getByTestId('routine-name').allTextContents();
  expect(await names()).toEqual(['Routine A', 'Routine B', 'Routine C', 'Routine D']);

  // Drag D's handle to the top.
  const handle = page.locator('[data-id="D"]').getByTestId('drag-handle');
  const first = await page.locator('[data-id="A"]').boundingBox();
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(first!.x + 50, first!.y + 10, { steps: 12 });
  await expect(page.locator('[data-id="D"]')).toHaveClass(/dragging/);
  // A "Drop here" slot marks where it will land (at the top), and the card is shifted to the right.
  await expect(page.getByTestId('drop-slot')).toBeVisible();
  expect(await page.getByTestId('routine-list').locator('> *').first().getAttribute('data-testid')).toBe('drop-slot');
  const lifted = await page.locator('[data-id="D"]').boundingBox();
  expect(lifted!.x).toBeGreaterThan(first!.x + 25);
  await page.mouse.up();
  await expect(page.getByTestId('drop-slot')).toHaveCount(0);
  await expect.poll(names).toEqual(['Routine D', 'Routine A', 'Routine B', 'Routine C']);
  // Dropping doesn't select a card (A stays the highlighted one).
  await expect(page.locator('[data-id="D"]')).not.toHaveClass(/dragging/);
  await expect(page.locator('[data-id="A"]')).toHaveClass(/selected/);
  await expect(page.locator('[data-id="D"]')).not.toHaveClass(/selected/);

  // Keyboard: focus A's handle and press ↓ twice.
  await page.locator('[data-id="A"]').getByTestId('drag-handle').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(names).toEqual(['Routine D', 'Routine B', 'Routine C', 'Routine A']);

  // The order is saved.
  await page.reload();
  expect(await names()).toEqual(['Routine D', 'Routine B', 'Routine C', 'Routine A']);
});

test('routine list is sorted by last used: starting a routine moves it to the top', async ({ page }) => {
  await fresh(page);
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const routines = ['A', 'B', 'C'].map((n) => ({ id: n, name: `Routine ${n}`, workSec: 20, restSec: 10, intervals: 8, sets: 1, setRestSec: 60, createdAt: now, updatedAt: now }));
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines }));
  });
  await page.reload();
  const names = () => page.getByTestId('routine-name').allTextContents();
  expect(await names()).toEqual(['Routine A', 'Routine B', 'Routine C']);

  // Selecting a card doesn't move it; starting it does.
  await page.locator('[data-id="C"]').click();
  expect(await names()).toEqual(['Routine A', 'Routine B', 'Routine C']);
  await page.locator('[data-id="C"]').getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toBeVisible();
  await page.reload();
  expect(await names()).toEqual(['Routine C', 'Routine A', 'Routine B']);
  await expect(page.locator('[data-id="C"]')).toHaveClass(/selected/);

  await page.locator('[data-id="B"]').getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toBeVisible();
  await page.reload();
  expect(await names()).toEqual(['Routine B', 'Routine C', 'Routine A']);
});

test('long routine list scrolls while the header stays visible', async ({ page }) => {
  await fresh(page);
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const routines = Array.from({ length: 15 }, (_, i) => ({ id: `r${i}`, name: `Routine ${i + 1}`, workSec: 20, restSec: 10, intervals: 8, sets: 1, setRestSec: 60, createdAt: now, updatedAt: now }));
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines }));
    localStorage.setItem('tabata.v1.lastUsed', 'r14');
  });
  await page.reload();
  const list = page.getByTestId('routine-list');
  // The highlighted (last used) routine is scrolled into view.
  await expect(page.locator('[data-id="r14"]')).toBeInViewport();
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(page.locator('[data-id="r0"]')).toBeInViewport();
  await expect(page.locator('[data-id="r14"]')).not.toBeInViewport();
  // Scrolling moves only the list: the header and New Routine button stay put.
  await page.locator('[data-id="r0"]').hover();
  await page.mouse.wheel(0, 5000);
  await expect(page.locator('[data-id="r14"]')).toBeInViewport();
  await expect(page.getByTestId('new-routine')).toBeInViewport();
  await expect(page.getByTestId('nav-settings')).toBeInViewport();
});

test('routines: edit, delete and default names', async ({ page }) => {
  await fresh(page);
  const cards = page.getByTestId('routine-card');

  await page.getByTestId('new-routine').click();
  await page.getByTestId('save').click();
  await page.getByTestId('new-routine').click();
  await expect(page.getByTestId('name-input')).toHaveValue('Routine 2');
  await page.getByTestId('cancel').click();
  await expect(cards).toHaveCount(2);

  await cards.nth(1).getByTestId('edit').click();
  await page.getByTestId('name-input').fill('Renamed');
  await page.getByTestId('save').click();
  await expect(cards.nth(1).getByTestId('routine-name')).toHaveText('Renamed');

  await expect(cards.first().getByTestId('duplicate')).toHaveCount(0);

  await cards.nth(1).getByTestId('delete').click();
  await page.getByTestId('confirm-yes').click();
  await expect(cards).toHaveCount(1);

  await page.reload();
  await expect(cards).toHaveCount(1);
});

test('settings: color, size and volume apply immediately and persist', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('nav-settings').click();

  await page.getByTestId('swatch-FFD60A').click();
  await expect(page.locator('.preview-digits')).toHaveCSS('color', 'rgb(255, 214, 10)');

  // Red is rejected.
  await page.getByTestId('color-input').evaluate((el: HTMLInputElement) => {
    el.value = '#ff0000';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.getByTestId('color-error')).toContainText('Red is reserved');
  await expect(page.locator('.preview-digits')).toHaveCSS('color', 'rgb(255, 214, 10)');

  await page.getByTestId('digitSize-plus').click();
  await expect(page.getByTestId('digitSize-input')).toHaveValue('45');
  await expect(page.getByTestId('size-slider')).toHaveValue('45');
  await page.getByTestId('volume-input').fill('30');
  await page.getByTestId('volume-input').press('Enter');
  await expect(page.getByTestId('volume-slider')).toHaveValue('30');
  // Rest beeps have their own volume.
  await page.getByTestId('restVolume-minus').click();
  await expect(page.getByTestId('restVolume-input')).toHaveValue('65');
  await expect(page.getByTestId('restVolume-slider')).toHaveValue('65');
  await expect(page.getByTestId('volume-input')).toHaveValue('30');
  await expect(page.getByTestId('restVolume-input')).toHaveValue('65');

  await page.reload();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('digitSize-input')).toHaveValue('45');
  await expect(page.getByTestId('volume-input')).toHaveValue('30');

  // The run screen uses the color and size.
  await page.getByTestId('nav-routines').click();
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toHaveText('WORK', { timeout: 7000 });
  await expect(page.getByTestId('run-digits')).toHaveCSS('color', 'rgb(255, 214, 10)');
  const fontPx = await page.getByTestId('run-digits').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontPx).toBeGreaterThan(200); // 45 % of an 800 px window is 360 px, capped to fit
});

test('timers: presets sorted short to long, create, edit, delete, run, pause and stop', async ({ page }) => {
  await instrumentAudio(page);
  await fresh(page, '?speed=10');
  await page.getByTestId('nav-timers').click();
  await expect(page.getByTestId('nav-timers')).toHaveClass(/active/);
  await expect(page.getByTestId('timer-duration')).toHaveText(['2:00', '3:00', '5:00', '10:00']);
  await expect(page.getByTestId('timer-count')).toHaveText('4 timers');
  // Square tiles, 4 per row: the shortest at the top left.
  const boxes = await Promise.all([0, 1, 2, 3].map((i) => page.getByTestId('timer-card').nth(i).boundingBox()));
  for (const b of boxes) expect(Math.abs(b!.width - b!.height)).toBeLessThan(1);
  for (let i = 1; i < 4; i++) {
    expect(boxes[i]!.y).toBe(boxes[0]!.y);
    expect(boxes[i]!.x).toBeGreaterThan(boxes[i - 1]!.x);
  }

  // New 3:30 timer (no name field): it lands between 3 and 5 minutes.
  await page.getByTestId('new-timer').click();
  await expect(page.getByTestId('nav-routines')).toBeDisabled();
  await page.getByTestId('minutes-input').fill('3');
  await page.getByTestId('seconds-input').fill('30');
  await expect(page.getByTestId('timer-name-input')).toHaveCount(0);
  await expect(page.getByTestId('timer-total')).toHaveText('Duration: 3:30');
  await page.getByTestId('save').click();
  await expect(page.getByTestId('timer-duration')).toHaveText(['2:00', '3:00', '3:30', '5:00', '10:00']);
  await expect(page.getByTestId('timer-name')).toHaveCount(0); // tiles show no name
  // The 5th tile starts the second row, under the first.
  const [first, fifth] = await Promise.all([0, 4].map((i) => page.getByTestId('timer-card').nth(i).boundingBox()));
  expect(fifth!.x).toBe(first!.x);
  expect(fifth!.y).toBeGreaterThan(first!.y);

  // 0:00 can't be saved.
  await page.getByTestId('timer-card').nth(1).getByTestId('edit').click();
  await page.getByTestId('minutes-input').fill('0');
  await expect(page.getByTestId('save')).toBeDisabled();
  // Edit "3 minutes" to 0:20: it moves to the top.
  await page.getByTestId('seconds-input').fill('20');
  await page.getByTestId('save').click();
  await expect(page.getByTestId('timer-duration')).toHaveText(['0:20', '2:00', '3:30', '5:00', '10:00']);

  // Delete asks first.
  await page.getByTestId('timer-card').last().getByTestId('delete').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('timer-card')).toHaveCount(4);

  // Kept after a reload.
  await page.reload();
  await page.getByTestId('nav-timers').click();
  await expect(page.getByTestId('timer-duration')).toHaveText(['0:20', '2:00', '3:30', '5:00']);

  // Run the 0:20 timer (2 s at ×10): pause and resume, then it finishes with beeps.
  await page.getByTestId('timer-card').first().getByTestId('start').click();
  await expect(page.getByTestId('timer-run-screen')).toBeVisible();
  await expect(page.getByTestId('timer-run-name')).toHaveText('20 seconds');
  await expect(page.getByTestId('run-ring')).toBeAttached();
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('pause')).toHaveText('▶ RESUME');
  const frozen = await page.getByTestId('run-digits').textContent();
  await page.waitForTimeout(600);
  await expect(page.getByTestId('run-digits')).toHaveText(frozen!);
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('run-phase')).toHaveText("TIME'S UP", { timeout: 5000 });
  await expect(page.getByTestId('run-digits')).toHaveText('0:00');
  expect(await page.evaluate(() => (window as unknown as { __beeps: unknown[] }).__beeps.length)).toBeGreaterThan(4);
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('timer-list')).toBeVisible();
});

test('timers: "Start!" when the timer starts and "Ten!" 10 s before the end', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __spoken: string[] };
    w.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: { speak: (u: SpeechSynthesisUtterance) => w.__spoken.push(u.text), cancel: () => undefined },
    });
  });
  await fresh(page, '?speed=5');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    localStorage.setItem('tabata.v1.timers', JSON.stringify({ version: 1, timers: [{ id: 't', name: '', durationSec: 15, createdAt: now, updatedAt: now }] }));
  });
  await page.reload();
  await page.getByTestId('nav-timers').click();
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toHaveText("TIME'S UP", { timeout: 10000 });
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).toEqual(['Start!', 'Ten!']);
});

test('stopwatch: counts up, pause, reset and stop; navigation is locked only while running', async ({ page }) => {
  await fresh(page, '?speed=60');
  await page.getByTestId('nav-stopwatch').click();
  await expect(page.getByTestId('nav-stopwatch')).toHaveClass(/active/);
  await expect(page.getByTestId('sw-digits')).toHaveText('00:00:00');
  await expect(page.getByTestId('sw-stop')).toBeDisabled();
  await expect(page.getByTestId('nav-routines')).toBeEnabled();

  // Running: counts up and the other pages can't be opened.
  await page.getByTestId('sw-start').click();
  await expect(page.getByTestId('sw-start')).toHaveText('PAUSE');
  await expect(page.getByTestId('sw-digits')).not.toHaveText('00:00:00');
  await expect(page.getByTestId('nav-routines')).toBeDisabled();
  await expect(page.getByTestId('nav-settings')).toBeDisabled();

  // Paused: the time freezes and the other pages can be opened; coming back shows it paused.
  await page.getByTestId('sw-start').click();
  await expect(page.getByTestId('sw-start')).toHaveText('▶ RESUME');
  const frozen = await page.getByTestId('sw-digits').textContent();
  await expect(page.getByTestId('nav-timers')).toBeEnabled();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('nav-stopwatch')).toHaveClass(/tab-paused/);
  await page.waitForTimeout(500);
  await page.getByTestId('nav-stopwatch').click();
  await expect(page.getByTestId('sw-digits')).toHaveText(frozen!);
  await expect(page.getByTestId('sw-start')).toHaveText('▶ RESUME');
  await expect(page.getByTestId('nav-stopwatch')).not.toHaveClass(/tab-paused/);

  // Reset: back to 00:00:00.
  await page.getByTestId('sw-reset').click();
  await expect(page.getByTestId('sw-digits')).toHaveText('00:00:00');

  // Stop: the time stays and navigation works.
  await page.getByTestId('sw-start').click();
  await page.waitForTimeout(1200); // over a minute at ×60
  await page.getByTestId('sw-stop').click();
  await expect(page.getByTestId('sw-label')).toHaveText('STOPPED');
  const stopped = await page.getByTestId('sw-digits').textContent();
  expect(stopped).toMatch(/^00:0[1-9]:\d\d$/);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('sw-digits')).toHaveText(stopped!);
  await expect(page.getByTestId('nav-routines')).toBeEnabled();
  await page.getByTestId('nav-routines').click();
  await expect(page.getByTestId('routine-list')).toBeVisible();
});

test('paused routine and timer can be left and resumed later', async ({ page }) => {
  await fresh(page);
  // Routine: running hides the top bar; paused shows it.
  await page.getByTestId('start').click();
  await expect(page.getByTestId('nav-timers')).toBeHidden();
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('nav-timers')).toBeVisible();
  await expect(page.getByTestId('nav-routines')).toHaveClass(/active/);
  const routineTime = await page.getByTestId('run-digits').textContent();

  // Switch to Timers, start a timer, pause it, go to the Stopwatch.
  await page.getByTestId('nav-timers').click();
  await expect(page.getByTestId('nav-routines')).toHaveClass(/tab-paused/);
  await page.getByTestId('timer-card').first().getByTestId('start').click();
  await page.waitForTimeout(1100);
  await page.getByTestId('pause').click();
  const timerTime = await page.getByTestId('run-digits').textContent();
  await page.getByTestId('nav-stopwatch').click();
  await expect(page.getByTestId('nav-timers')).toHaveClass(/tab-paused/);
  await page.waitForTimeout(1200);

  // Back to the routine: same paused second; resume carries on.
  await page.getByTestId('nav-routines').click();
  await expect(page.getByTestId('run-screen')).toBeVisible();
  await expect(page.getByTestId('run-digits')).toHaveText(routineTime!);
  await expect(page.getByTestId('pause')).toHaveText('▶ RESUME');
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('nav-timers')).toBeHidden();
  await expect(page.getByTestId('run-digits')).not.toHaveText(routineTime!, { timeout: 3000 });

  // Stop it: the Routines tab shows the list again.
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('routine-list')).toBeVisible();
  await expect(page.getByTestId('nav-routines')).not.toHaveClass(/tab-paused/);

  // The timer is still waiting, paused at the same second.
  await page.getByTestId('nav-timers').click();
  await expect(page.getByTestId('timer-run-screen')).toBeVisible();
  await expect(page.getByTestId('run-digits')).toHaveText(timerTime!);
});

test('class: create and save a class, then start it from the list, stop, see progress and continue', async ({ page }) => {
  await fresh(page, '?speed=10');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const r = (id: string, name: string) => ({ id, name, workSec: 2, restSec: 1, intervals: 1, sets: 1, setRestSec: 60, createdAt: now, updatedAt: now });
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines: [r('A', 'Warm up'), r('B', 'Finisher')] }));
    localStorage.setItem('tabata.v1.timers', JSON.stringify({ version: 1, timers: [{ id: 'T', durationSec: 60, createdAt: now, updatedAt: now }] }));
  });
  await page.reload();

  // The Classes tab is the first of the main tabs.
  await expect(page.locator('.tabs-main .tab-main')).toHaveText(['Classes', 'Routines', 'Timers', 'Stopwatch']);
  await page.getByTestId('nav-classes').click();
  await expect(page.getByTestId('class-count')).toHaveText('0 classes');

  // New class: an editor with Save class (disabled until something is added); the top bar is locked.
  await page.getByTestId('new-class').click();
  await expect(page.getByTestId('class-name-input')).toHaveValue('Class 1');
  await expect(page.getByTestId('save-class')).toHaveText('✓ Save class');
  await expect(page.getByTestId('save-class')).toBeDisabled();
  await expect(page.getByTestId('start-class')).toHaveCount(0);
  await expect(page.getByTestId('nav-routines')).toBeDisabled();

  // Routines on the left, timers on the right, each with its details.
  const routinesBox = await page.getByTestId('pick-routines').boundingBox();
  const timersBox = await page.getByTestId('pick-timers').boundingBox();
  expect(timersBox!.x).toBeGreaterThan(routinesBox!.x + routinesBox!.width - 1);
  await expect(page.locator('[data-testid="add-routine"][data-id="A"]')).toContainText('Rounds');

  // Add Finisher, the timer and Warm up, then move Warm up to the top.
  await page.locator('[data-testid="add-routine"][data-id="B"]').click();
  await page.locator('[data-testid="add-timer"][data-id="T"]').click();
  await page.locator('[data-testid="add-routine"][data-id="A"]').click();
  const itemNames = () => page.getByTestId('item-name').allTextContents();
  expect(await itemNames()).toEqual(['Finisher', '1:00', 'Warm up']);
  await expect(page.locator('[data-testid="add-routine"][data-id="A"]').getByTestId('pick-used')).toHaveText('In class');
  await page.getByTestId('item-up').nth(2).click();
  await page.getByTestId('item-up').nth(1).click();
  expect(await itemNames()).toEqual(['Warm up', 'Finisher', '1:00']);
  await page.getByTestId('item-down').nth(1).click();
  expect(await itemNames()).toEqual(['Warm up', '1:00', 'Finisher']);
  await page.getByTestId('class-name-input').fill('Monday class');

  // Save class: back to the list, where the class appears with ▶ Start.
  await page.getByTestId('save-class').click();
  await expect(page.getByTestId('class-list')).toBeVisible();
  await expect(page.getByTestId('class-name')).toHaveText('Monday class');
  await page.reload();
  await page.getByTestId('nav-classes').click();
  await expect(page.getByTestId('class-name')).toHaveText('Monday class');

  // Clicking the card opens the class page: the saved list and Start class (no editing there).
  await page.getByTestId('class-card').click();
  await expect(page.getByTestId('class-title')).toHaveText('Monday class');
  expect(await itemNames()).toEqual(['Warm up', '1:00', 'Finisher']);
  await expect(page.getByTestId('item-up')).toHaveCount(0);
  await expect(page.getByTestId('class-add')).toHaveCount(0);
  await page.getByTestId('all-classes').click();

  // ▶ Start on the card: the first routine plays, then the timer starts by itself.
  await page.getByTestId('class-card').getByTestId('start-class').click();
  await expect(page.getByTestId('run-screen')).toBeVisible();
  await expect(page.getByTestId('run-class-pos')).toHaveText('1 / 3');
  await expect(page.getByTestId('class-band-item')).toHaveCount(3);
  await expect(page.getByTestId('class-band-item').first()).toHaveAttribute('data-state', 'now');
  await expect(page.getByTestId('class-next-line')).toContainText('Up next: Timer 1 minute', { timeout: 10000 });
  await expect(page.getByTestId('timer-run-screen')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('run-class-pos')).toHaveText('2 / 3');
  // The class band at the top: Warm up done, the timer playing, Finisher to come.
  const bandStates = () => page.getByTestId('class-band-item').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.state));
  expect(await bandStates()).toEqual(['done', 'now', 'todo']);
  await expect(page.getByTestId('class-band-item')).toHaveText([/Warm up/, /Timer 1:00/, /Finisher/]);

  // Stop goes back to the class page: Warm up is done, the timer is playing now.
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('class-screen')).toBeVisible();
  const states = () => page.getByTestId('class-item').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.state));
  expect(await states()).toEqual(['done', 'now', 'todo']);
  await expect(page.getByTestId('item-state')).toHaveText(['Done', 'Playing now']);
  await expect(page.getByTestId('class-status')).toHaveText('Paused at item 2 of 3');
  await expect(page.getByTestId('edit-class')).toBeDisabled();
  await expect(page.getByTestId('nav-classes')).toHaveClass(/tab-paused/);

  // Other pages can be opened; the Classes tab comes back to this class.
  await page.getByTestId('nav-routines').click();
  await expect(page.getByTestId('routine-list')).toBeVisible();
  await page.getByTestId('nav-classes').click();
  await expect(page.getByTestId('class-screen')).toBeVisible();

  // Continue resumes the timer; then Finisher plays and the class is complete.
  await page.getByTestId('continue-class').click();
  await expect(page.getByTestId('timer-run-screen')).toBeVisible();
  await expect(page.getByTestId('pause')).toHaveText('PAUSE');
  await expect(page.getByTestId('run-screen')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('run-class-pos')).toHaveText('3 / 3');
  await expect(page.getByTestId('class-next-line')).toHaveText('Class complete!', { timeout: 10000 });
  await expect(page.getByTestId('class-next')).toBeHidden();
  await page.getByTestId('stop').click(); // ← Back to class
  await expect(page.getByTestId('class-screen')).toBeVisible();
  expect(await states()).toEqual(['done', 'done', 'done']);
  await expect(page.getByTestId('class-status')).toHaveText('✓ Class complete');
  await expect(page.getByTestId('start-class')).toHaveText('▶ Start class again');
  await expect(page.getByTestId('nav-classes')).not.toHaveClass(/tab-paused/);
});

test('class: Cancel discards a new class; editing; stopping between items; End class; deleting a routine', async ({ page }) => {
  await fresh(page, '?speed=10');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const r = (id: string, name: string) => ({ id, name, workSec: 2, restSec: 1, intervals: 1, sets: 1, setRestSec: 60, createdAt: now, updatedAt: now });
    localStorage.setItem('tabata.v1.routines', JSON.stringify({ version: 1, routines: [r('A', 'One'), r('B', 'Two')] }));
    const items = [{ id: 'i1', kind: 'routine', refId: 'A' }, { id: 'i2', kind: 'routine', refId: 'B' }, { id: 'i3', kind: 'routine', refId: 'A' }];
    localStorage.setItem('tabata.v1.classes', JSON.stringify({ version: 1, classes: [{ id: 'C', name: 'Short', items, createdAt: now, updatedAt: now }] }));
  });
  await page.reload();
  await page.getByTestId('nav-classes').click();

  // A new class that isn't saved never appears in the list.
  await page.getByTestId('new-class').click();
  await page.locator('[data-testid="add-routine"][data-id="A"]').click();
  await page.getByTestId('cancel-class').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('class-card')).toHaveCount(1);

  // Editing a saved class changes it only on Save class.
  await page.getByTestId('class-card').getByTestId('edit').click();
  await expect(page.getByTestId('class-name-input')).toHaveValue('Short');
  await page.getByTestId('item-remove').nth(2).click();
  await page.getByTestId('cancel-class').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('class-screen')).toBeVisible();
  await expect(page.getByTestId('item-name')).toHaveText(['One', 'Two', 'One']);

  // Start from the class page; back to the class while "Up next" counts down.
  await page.getByTestId('start-class').click();
  await expect(page.getByTestId('class-next')).toBeVisible({ timeout: 10000 });
  await page.getByTestId('stop').click();
  const states = () => page.getByTestId('class-item').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.state));
  expect(await states()).toEqual(['done', 'next', 'todo']);
  await expect(page.getByTestId('item-state')).toHaveText(['Done', 'Up next']);
  await expect(page.getByTestId('class-status')).toHaveText('1 of 3 done');
  await page.getByTestId('all-classes').click();
  await expect(page.getByTestId('class-in-progress')).toBeVisible();
  await expect(page.getByTestId('class-card').getByTestId('continue-class')).toHaveText('▶ Continue');
  await expect(page.getByTestId('class-card').getByTestId('edit')).toBeDisabled();
  await page.getByTestId('class-card').click();

  // End class clears the marks and goes back to the list of classes.
  await page.getByTestId('end-class').click();
  await expect(page.getByTestId('class-list')).toBeVisible();
  await expect(page.getByTestId('class-in-progress')).toHaveCount(0);
  await expect(page.getByTestId('class-card').getByTestId('start-class')).toHaveText('▶ Start');
  await page.getByTestId('class-card').click();
  expect(await states()).toEqual(['todo', 'todo', 'todo']);
  await expect(page.getByTestId('start-class')).toHaveText('▶ Start class');

  // Deleting routine "One" removes both of its entries from the class.
  await page.getByTestId('nav-routines').click();
  await page.locator('[data-id="A"]').getByTestId('delete').click();
  await page.getByTestId('confirm-yes').click();
  await page.getByTestId('nav-classes').click();
  await page.getByTestId('class-card').click();
  await expect(page.getByTestId('item-name')).toHaveText(['Two']);
});

test('run screen: the progress bar under the counter fills from left to right', async ({ page }) => {
  await fresh(page, '?speed=5');
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-phase')).toHaveText('WORK', { timeout: 7000 });
  const fill = page.getByTestId('run-progress');
  const width = () => fill.evaluate((el) => el.getBoundingClientRect().width);
  const track = await fill.evaluate((el) => el.parentElement!.getBoundingClientRect());
  const box1 = await fill.boundingBox();
  const w1 = await width();
  await page.waitForTimeout(800);
  const w2 = await width();
  // It grows as the period runs, and starts at the left edge of the bar.
  expect(w2).toBeGreaterThan(w1);
  expect(Math.abs(box1!.x - track.left)).toBeLessThan(1);
  expect(w2).toBeLessThan(track.width);
});

// TEMPORARY: remove with the "Bars" preview buttons.
test('progress-bar previews: Bars 1 / 2 / 3 run the highlighted routine with each design', async ({ page }) => {
  await fresh(page, '?speed=10');
  for (const n of [1, 2, 3]) {
    await page.getByTestId(`nav-bars-${n}`).click();
    await expect(page.locator(`.run-screen.bars-v${n}`)).toBeVisible();
    await expect(page.getByTestId('run-phase')).toHaveText(/GET READY|WORK/);
    await page.getByTestId('stop').click();
    await expect(page.getByTestId('routine-list')).toBeVisible();
  }
  // The normal Start keeps the current look.
  await page.getByTestId('start').click();
  await expect(page.locator('.run-screen')).not.toHaveClass(/bars-v/);
});
