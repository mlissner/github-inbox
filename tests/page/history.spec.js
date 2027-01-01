// The browser's Back and Forward buttons, and loading the page again.
import { before, event, item } from '../js/sample.js';
import { expect, test } from './app.js';

/** @import {App} from './app.js' */

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';
const DRIFT = 'Compass drifts near the poles';
const NORTH = 'Use true north';
const ONE = 'acme/atlas#1';

/** @param {App} app @param {string} title */
const isOpen = (app, title) =>
  expect(app.details.getByRole('heading', { name: title })).toBeVisible();
/** @param {App} app @param {string} name */
const tab = (app, name) =>
  app.page
    .getByRole('group', { name: 'Inbox sections' })
    .getByRole('button', { name, exact: false });
/** @param {App} app @param {string} name */
const isTab = (app, name) =>
  expect(tab(app, name)).toHaveAttribute('aria-pressed', 'true');
/** @param {App} app */
const steps = (app) => app.page.evaluate(() => history.length);

/**
 * Where a row is on the screen, once the browser has settled. Looks the row up only then,
 * because a redraw in the meantime replaces it.
 *
 * @param {App} app
 * @param {string} title
 */
const heightOf = (app, title) =>
  app.list.evaluate(async (main, title) => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    const rows = [...main.querySelectorAll('.row')];
    const row = rows.find((one) => one.textContent?.includes(title));
    if (!row) throw new Error(`There is no row for ${title}`);
    return row.getBoundingClientRect().top;
  }, title);

/** Enough threads to scroll. */
const many = () =>
  Array.from({ length: 130 }, (_, i) =>
    item({
      id: `acme/atlas#${i}`,
      number: i,
      title: `Thread ${i}.`,
      events: [
        event('opened_issue', before({ minutes: i + 1 }, new Date().toISOString())),
      ],
    }),
  );

test('back and forward move between sections, folders and threads', async ({ app }) => {
  await app.open();
  await tab(app, 'Your threads').click();
  await app.opener(DRIFT).click();
  await isOpen(app, DRIFT);
  await app.opener(NORTH).click();
  await isOpen(app, NORTH);
  await app.folders.getByRole('button', { name: 'Snoozed' }).click();
  await expect(app.thread).toBeHidden();

  await app.page.goBack();
  await isOpen(app, NORTH);
  await isTab(app, 'Your threads');
  await app.page.goBack();
  await isOpen(app, DRIFT);
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  await isTab(app, 'Your threads');
  await app.page.goBack();
  await isTab(app, 'Needs you');

  for (let i = 0; i < 3; i++) await app.page.goForward();
  await isOpen(app, NORTH);
  await app.page.goForward();
  await expect(app.folders.getByRole('button', { name: 'Snoozed' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('a repository and its rules are places too', async ({ app }) => {
  await app.open();
  await app.folders.getByRole('button', { name: 'atlas' }).click();
  await app.page.getByRole('button', { name: 'Rules for this repository' }).click();
  const picker = app.page.getByRole('combobox', { name: 'Repository' });
  await expect(picker).toHaveValue('acme/atlas');
  await picker.selectOption('acme/globe');
  await app.page.goBack();
  await expect(picker).toHaveValue('acme/atlas');
  await app.page.goBack();
  await expect(app.list).toContainText('atlas, 2 threads');
  await app.page.goBack();
  await isTab(app, 'Needs you');
});

test('running through the list is one step', async ({ app }) => {
  await app.open();
  await tab(app, 'All').click();
  const { keyboard } = app.page;
  for (let i = 0; i < 4; i++) await keyboard.press('j');
  await isOpen(app, NORTH);
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  await isTab(app, 'All');
  await app.page.goForward();
  await isOpen(app, NORTH);
});

test('finishing threads one after the other is no step', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const length = await steps(app);
  await app.details.getByRole('button', { name: 'Done' }).click();
  await isOpen(app, TILES);
  expect(await steps(app)).toBe(length);
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  await isTab(app, 'Needs you');
});

test('closing a thread leads back to its list, and forward opens it', async ({
  app,
}) => {
  await app.open();
  await tab(app, 'Your threads').click();
  await app.opener(DRIFT).click();
  await app.opener(NORTH).click();
  await app.page.keyboard.press('Escape');
  await expect(app.thread).toBeHidden();
  await app.page.goForward();
  await isOpen(app, DRIFT);
  await app.page.keyboard.press('Escape');
  await expect(app.thread).toBeHidden();
  await app.page.goBack();
  await isTab(app, 'Needs you');
});

test('moving on right after closing a thread is kept', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  // in one go, before the browser has gone back
  await app.page.evaluate(() => {
    /** @param {string} name */
    const click = (name) =>
      /** @type {HTMLElement} */ (
        document.querySelector(`[data-focus="${name}"]`)
      ).click();
    click('details:close');
    click('nav:done');
  });
  await expect(app.list).toContainText('Finished threads');
  await app.page.waitForTimeout(200);
  await expect(app.list).toContainText('Finished threads');
  await app.page.goBack();
  await isTab(app, 'Needs you');
  await app.page.goForward();
  await expect(app.list).toContainText('Finished threads');
});

test('a thread that is done by now opens, with a way to bring it back', async ({
  app,
}) => {
  await app.open();
  await app.opener(LABELS).click();
  await app.opener(TILES).click();
  await app.row(LABELS).hover();
  await app.row(LABELS).getByRole('button', { name: /^Done/ }).click();
  await expect(app.row(LABELS)).toHaveCount(0);
  await app.page.goBack();
  await isOpen(app, LABELS);
  await expect(app.row(LABELS)).toHaveCount(0);
  await app.details.getByRole('button', { name: 'Move to inbox' }).click();
  await expect(app.row(LABELS)).toBeVisible();
});

test('a thread that is gone gives its list, and says so', async ({ app }) => {
  await app.open();
  await tab(app, 'Your threads').click();
  await app.opener(DRIFT).click();
  await app.opener(NORTH).click();
  await app.arrive({ removed: ['acme/compass#7'] });
  await expect(app.row(DRIFT)).toHaveCount(0);
  await app.page.goBack();
  await expect(app.message).toContainText('no longer here');
  await expect(app.thread).toBeHidden();
  await isTab(app, 'Your threads');
  await app.page.goBack();
  await isTab(app, 'Needs you'); // no step is wasted on it
});

test('undo returns to a closed thread, and back goes to the list', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  await app.details.getByRole('button', { name: 'Close pull request' }).click();
  await isOpen(app, LABELS);
  await app.message.getByRole('button', { name: 'Undo' }).click();
  await isOpen(app, TILES);
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  await expect(app.row(TILES)).toBeVisible();
});

test('a search is one step, and its box follows', async ({ app }) => {
  await app.open();
  const box = app.page.getByRole('searchbox');
  await box.pressSequentially('compass', { delay: 60 });
  await expect(app.row(DRIFT)).toBeVisible();
  await box.fill('north');
  await expect(app.row(NORTH)).toBeVisible();
  await expect(app.row(DRIFT)).toHaveCount(0);
  await app.opener(NORTH).click();
  await isOpen(app, NORTH);
  await app.page.goBack();
  await expect(box).toHaveValue('north');
  await app.page.goBack();
  await expect(box).toHaveValue('');
  await isTab(app, 'Needs you');
  await box.fill('comp'); // and leave before the search starts
  await app.page.goForward();
  await expect(box).toHaveValue('north');
  await app.page.waitForTimeout(300);
  await expect(box).toHaveValue('north');
  await expect(app.row(NORTH)).toBeVisible();
});

test('the list is where you left it, and so is the focus', async ({ app }) => {
  await app.open({ threads: many() });
  await tab(app, 'All').click();
  await app.page.getByRole('button', { name: 'Show more, 30 left' }).click();
  await app.opener('Thread 120.').click();
  await isOpen(app, 'Thread 120.');
  await expect(app.row('Thread 120.')).toBeInViewport();
  const height = await heightOf(app, 'Thread 120.');
  await app.folders.getByRole('button', { name: 'Snoozed' }).click();
  await expect(app.list).toContainText('Nothing snoozed');
  await app.page.goBack();
  await isOpen(app, 'Thread 120.');
  expect(await heightOf(app, 'Thread 120.')).toBeCloseTo(height, -1);
  // the list was in sight all along, so it stays where it is now
  await app.list.evaluate((main) => main.scrollTo(0, 500));
  await expect(app.row('Thread 6.')).toBeInViewport();
  const height6 = await heightOf(app, 'Thread 6.');
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  expect(await heightOf(app, 'Thread 6.')).toBeCloseTo(height6, -1);
  await expect(app.opener('Thread 120.')).toBeFocused();
});

test('news leaves a scrolled list where it is', async ({ app }) => {
  const threads = many();
  await app.open({ threads });
  await tab(app, 'All').click();
  await app.opener('Thread 60.').click();
  await isOpen(app, 'Thread 60.');
  const height = await heightOf(app, 'Thread 60.');
  const last = { ...threads[99], title: 'Thread 99, renamed' };
  await app.arrive({ threads: [last] });
  await expect(app.row('Thread 99, renamed')).toHaveCount(1);
  expect(await heightOf(app, 'Thread 60.')).toBeCloseTo(height, -1);
});

test('an unsent comment is still there', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const box = app.details.getByRole('textbox', { name: 'Your comment' });
  await box.fill('Half a thought');
  await app.page.goBack();
  await expect(app.row(LABELS)).toContainText('Draft');
  await app.page.goForward();
  await expect(box).toHaveValue('Half a thought');
  await expect(box).toBeFocused();
  await expect
    .poll(async () => (await app.saved()).replies[ONE]?.text)
    .toBe('Half a thought');
});

test('back closes an open menu', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  await app.page.keyboard.press('s');
  const menu = app.page.getByRole('dialog', { name: 'Snooze until' });
  await expect(menu).toBeVisible();
  await app.page.goBack();
  await expect(menu).toBeHidden();
  await expect(app.thread).toBeHidden();
});

test('loading the page again keeps the place and the history', async ({ app }) => {
  await app.open();
  await tab(app, 'Your threads').click();
  await app.opener(DRIFT).click();
  await isOpen(app, DRIFT);
  await app.page.reload();
  await isOpen(app, DRIFT);
  await isTab(app, 'Your threads');
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  await isTab(app, 'Your threads');
  await app.page.goBack();
  await isTab(app, 'Needs you');
});

test('coming back from another site keeps the place', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  await isOpen(app, TILES);
  await app.page.goto('about:blank');
  await app.page.goBack();
  await isOpen(app, TILES);
  await app.page.keyboard.press('Escape');
  await expect(app.thread).toBeHidden();
  await app.page.goForward();
  await isOpen(app, TILES);
});

test('the address and the history give nothing away', async ({ app }) => {
  await app.open();
  const bare = `${new URL(app.page.url()).origin}/`;
  await app.folders.getByRole('button', { name: 'atlas' }).click();
  await app.opener(LABELS).click();
  await isOpen(app, LABELS);
  expect(app.page.url()).toBe(bare);
  expect(await app.page.title()).toBe('GitHub inbox');
  expect(typeof (await app.page.evaluate(() => history.state))).toBe('number');
  await app.page.goBack();
  await app.page.goBack();
  await isTab(app, 'Needs you');
  expect(app.page.url()).toBe(bare); // the link with the ticket is gone
});

test('a new link in the same tab signs in, and back still works', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  await isOpen(app, LABELS);
  const link = await app.newLink();
  await app.page.evaluate((hash) => {
    localStorage.clear(); // as after stopping the app and starting it again
    Object.assign(window, { old: true });
    location.hash = hash;
  }, new URL(link).hash);
  await app.page.waitForFunction(() => !('old' in window));
  await isTab(app, 'Needs you');
  await expect(app.thread).toBeHidden();
  expect(new URL(app.page.url()).hash).toBe('');
  await app.page.goBack();
  await isOpen(app, LABELS);
  await app.page.goBack();
  await expect(app.thread).toBeHidden();
  await isTab(app, 'Needs you');
});

test('skipping to the list is no step', async ({ app }) => {
  await app.open();
  const length = await steps(app);
  await app.page.getByRole('link', { name: 'Skip to the list' }).focus();
  await app.page.keyboard.press('Enter');
  await expect(app.list).toBeFocused();
  expect(await steps(app)).toBe(length);
});

test.describe('on a small screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('back returns from a thread to the same spot in the list', async ({ app }) => {
    await app.open({ threads: many() });
    await tab(app, 'All').click();
    for (const leave of [
      () => app.page.goBack(),
      () => app.page.keyboard.press('Escape'),
    ]) {
      await app.list.evaluate((main) => main.scrollTo(0, 0));
      await app.opener('Thread 60.').scrollIntoViewIfNeeded();
      await expect(app.row('Thread 60.')).toBeInViewport();
      const height = await heightOf(app, 'Thread 60.');
      // not Playwright's click, which would scroll first
      await app.opener('Thread 60.').evaluate((row) => {
        row.focus({ preventScroll: true });
        if (row instanceof HTMLElement) row.click();
      });
      await expect(app.list).toBeHidden();
      await leave();
      await expect(app.opener('Thread 60.')).toBeFocused();
      expect(await heightOf(app, 'Thread 60.')).toBeCloseTo(height, -1);
    }
    await app.page.goForward();
    await expect(
      app.details.getByRole('heading', { name: 'Thread 60.' }),
    ).toBeFocused();
  });
});

test('back and forward step through the types you showed', async ({ app }) => {
  await app.open();
  /** @param {string} name */
  const type = (name) =>
    app.list
      .getByRole('group', { name: 'Types to show' })
      .getByRole('button', { name });
  /** @param {string} name */
  const isType = (name) => expect(type(name)).toHaveAttribute('aria-pressed', 'true');
  await type('PRs').click();
  await app.opener(TILES).click();
  await isOpen(app, TILES);
  await type('Issues').click();
  await expect(app.row(LABELS)).toBeVisible();
  await expect(app.row(TILES)).toHaveCount(0);

  await app.page.goBack();
  await isType('PRs');
  await isOpen(app, TILES);
  await expect(app.row(LABELS)).toHaveCount(0);
  await app.page.goBack();
  await app.page.goBack();
  await isType('All types');
  await expect(app.row(LABELS)).toBeVisible();
  await app.page.goForward();
  await isType('PRs');
  // loading again keeps the type of this step, not the one chosen last
  await app.page.reload();
  await isType('PRs');
});
