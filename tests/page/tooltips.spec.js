// What a control does and its key, when the mouse rests on it.
import { inbox } from '../js/sample.js';
import { expect, test } from './app.js';

/** @import {Locator} from '@playwright/test' */
/** @import {App} from './app.js' */

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';

/** @param {App} app */
const tip = (app) => app.page.locator('#tip');

/** @param {App} app @param {Locator} control */
async function rest(app, control) {
  await app.page.mouse.move(0, 0); // or the mouse may be there already, and not move
  const row = control.locator('xpath=ancestor::li[contains(@class, "row")]');
  if (await row.count()) await row.hover(); // which shows its buttons
  await control.hover();
}

/** @param {App} app @param {Locator} control @param {string | RegExp} text */
async function shows(app, control, text) {
  await rest(app, control);
  await expect(tip(app)).toBeVisible();
  await expect(tip(app)).toHaveText(text);
  await expect(tip(app)).toBeInViewport({ ratio: 1 });
}

/** @param {App} app @param {Locator} control */
async function showsNothing(app, control) {
  await rest(app, control);
  await app.page.waitForTimeout(700); // longer than it takes to show
  await expect(tip(app)).toBeHidden();
}

test('the buttons of an open thread show their keys', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  /** @param {string} name */
  const button = (name) => app.details.getByRole('button', { name, exact: true });
  await shows(app, button('Done'), 'Donee');
  await shows(app, button('Snooze'), 'Snoozes');
  await shows(app, button('Unsubscribe'), 'Unsubscribem');
  await shows(app, button('Close details'), 'CloseEsc');
  const github = app.details.getByRole('link', { name: 'Open on GitHub' });
  await shows(app, github, 'Open on GitHubo');
  await shows(app, app.page.getByRole('searchbox'), 'Search/');
});

test('the reply box shows its keys, but not while you type', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const box = app.details.getByRole('textbox', { name: 'Your comment' });
  await shows(app, box, 'Write a commentr');
  await app.page.keyboard.press('r');
  await expect(tip(app)).toBeHidden();
  await showsNothing(app, box);
  await box.fill('Thanks');
  const send = app.details.getByRole('button', { name: 'Comment', exact: true });
  await shows(app, send, /^Comment(Ctrl|⌘) \+ Enter$/);
});

test('a row shows a key only if it would act on that row', async ({ app }) => {
  await app.open();
  /** @param {string} title */
  const done = (title) => app.row(title).locator('.acts button').first();
  await shows(app, done(LABELS), 'Done');
  await showsNothing(app, app.row(LABELS).locator('.ck'));

  await app.opener(LABELS).click();
  await shows(app, done(LABELS), 'Donee');
  await shows(app, app.row(LABELS).locator('.ck'), 'Selectx');
  await shows(app, done(TILES), 'Done');

  // now the keys act on the selected thread, and no longer on the open one
  await app.row(TILES).getByRole('checkbox').check();
  await shows(app, done(TILES), 'Donee');
  await shows(app, done(LABELS), 'Done');
  const above = app.page.locator('#top').getByRole('button', { name: 'Done' });
  await shows(app, above, 'Donee');
  await showsNothing(app, app.details.getByRole('button', { name: 'Done' }));
});

test('Undo and the help show their keys', async ({ app }) => {
  await app.open();
  await app.page.keyboard.press('j');
  await app.page.keyboard.press('e');
  await shows(app, app.message.getByRole('button', { name: 'Undo' }), 'Undoz');
  await app.page.keyboard.press('?');
  await expect(tip(app)).toBeHidden();
  const help = app.page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await shows(app, help.getByRole('button', { name: 'Close' }), 'CloseEsc');
});

test('it goes away when you click, scroll or leave', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const snooze = app.details.getByRole('button', { name: 'Snooze' });
  await shows(app, snooze, 'Snoozes');
  await app.page.mouse.move(0, 0);
  await expect(tip(app)).toBeHidden();
  await shows(app, snooze, 'Snoozes');
  await snooze.click();
  await expect(tip(app)).toBeHidden();
  await app.page.keyboard.press('Escape');
  await shows(app, snooze, 'Snoozes');
  await app.page.mouse.wheel(0, 100);
  await expect(tip(app)).toBeHidden();
});

test('it survives drawing the page again', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  await shows(app, app.details.getByRole('button', { name: 'Done' }), 'Donee');
  const labels = inbox()[0];
  labels.title = 'Map labels overlap everywhere';
  await app.arrive({ threads: [labels] });
  await expect(app.details).toContainText(labels.title);
  await expect(tip(app)).toBeVisible();
});

test('it stays away while you use the keyboard', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  await shows(app, app.details.getByRole('button', { name: 'Done' }), 'Donee');
  await app.page.keyboard.press('j'); // draws another button under the mouse
  await expect(app.details.getByRole('heading', { name: TILES })).toBeVisible();
  await app.page.waitForTimeout(700);
  await expect(tip(app)).toBeHidden();
});

test.describe('on a small screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('it stays inside the window', async ({ app }) => {
    await app.open();
    await app.opener(LABELS).click();
    const close = app.details.getByRole('button', { name: 'Close details' });
    await shows(app, close, 'CloseEsc');
  });
});
