// Using the page without a mouse, and with a screen reader.
import AxeBuilder from '@axe-core/playwright';
import { event, inbox } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';
const ONE = 'acme/atlas#1';

test('shortcuts: read, finish, undo', async ({ app }) => {
  await app.open();
  const { keyboard } = app.page;
  await keyboard.press('j');
  await expect(app.details.getByRole('heading', { name: LABELS })).toBeVisible();
  await keyboard.press('j');
  await expect(app.details.getByRole('heading', { name: TILES })).toBeVisible();
  await keyboard.press('k');
  await expect(app.details.getByRole('heading', { name: LABELS })).toBeVisible();
  await keyboard.press('e');
  await expect(app.row(LABELS)).toHaveCount(0);
  await keyboard.press('z');
  await expect(app.row(LABELS)).toBeVisible();
  await keyboard.press('Escape');
  await expect(app.details).toBeHidden();
});

test('shortcuts act on the selected threads', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).focus();
  await app.page.keyboard.press('x');
  await app.opener(TILES).focus();
  await app.page.keyboard.press('x');
  await app.page.keyboard.press('m');
  await expect(app.message).toContainText('Unsubscribed, 2 threads');
});

test('holding a key down does not run through the whole list', async ({ app }) => {
  await app.open();
  await app.page.keyboard.press('j');
  await app.page.keyboard.down('e');
  await app.page.keyboard.down('e'); // repeats, as the key is still down
  await app.page.keyboard.up('e');
  await expect(app.row(LABELS)).toHaveCount(0);
  await expect(app.row(TILES)).toBeVisible();
});

test('typing in the search box is not a shortcut', async ({ app }) => {
  await app.open();
  await app.page.keyboard.press('/');
  await app.page.keyboard.type('zoom');
  await expect(app.page.getByRole('searchbox')).toHaveValue('zoom');
  await expect(app.message).toBeEmpty();
});

test('Enter moves into a thread and Escape returns to its row', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).focus();
  await app.page.keyboard.press('Enter');
  await expect(app.details.getByRole('heading', { name: LABELS })).toBeFocused();
  await app.page.keyboard.press('Escape');
  await expect(app.opener(LABELS)).toBeFocused();
});

test('the snooze menu takes the focus and gives it back', async ({ app }) => {
  await app.open();
  await app.page.keyboard.press('j');
  await app.page.keyboard.press('s');
  const menu = app.page.getByRole('dialog', { name: 'Snooze until' });
  await expect(menu.getByRole('button', { name: 'Tomorrow' })).toBeFocused();
  await app.page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: 'In three days' })).toBeFocused();
  await app.page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(app.details.getByRole('button', { name: 'Snooze' })).toBeFocused();
  await expect(app.details).toBeVisible();
});

test('the focus survives drawing the page again', async ({ app }) => {
  await app.open();
  const done = app.folders.getByRole('button', { name: 'Done' });
  await done.focus();
  await app.page.keyboard.press('Enter');
  await expect(done).toHaveAttribute('aria-current', 'page');
  await expect(done).toBeFocused();
  await app.folders.getByRole('button', { name: 'Inbox' }).click();
  await app.opener(TILES).focus();
  const labels = inbox()[0];
  labels.events.push(
    event('comment', new Date().toISOString(), { text: 'news', mentions_me: true }),
  );
  await app.arrive({ threads: [labels] });
  await expect(app.row(LABELS)).toContainText('news');
  await expect(app.opener(TILES)).toBeFocused();
});

test('after a row leaves, the focus is on the one that took its place', async ({
  app,
}) => {
  await app.open();
  await app.opener(LABELS).focus();
  await app.page.keyboard.press('e');
  await expect(app.row(LABELS)).toHaveCount(0);
  await expect(app.opener(TILES)).toBeFocused();
  await expect
    .poll(async () => (await app.saved()).states[ONE].done_until)
    .toBeTruthy();
});

test('the help lists the shortcuts', async ({ app }) => {
  await app.open();
  await app.page.keyboard.press('?');
  const help = app.page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toContainText('Unsubscribe');
  await app.page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('no accessibility problems that a checker can find', async ({ app }) => {
  await app.open();
  const check = async () => {
    const { violations } = await new AxeBuilder({ page: app.page })
      .exclude('.size') // the dividers belong to no region: they stand between two
      .analyze();
    return violations.map(({ id, nodes }) => [
      id,
      ...nodes.map((node) => node.html.slice(0, 160)),
    ]);
  };
  expect(await check(), 'the list').toEqual([]);
  await app.opener(LABELS).click();
  expect(await check(), 'a thread').toEqual([]);
  await app.page.keyboard.press('s');
  expect(await check(), 'the snooze menu').toEqual([]);
  await app.page.keyboard.press('Escape');
  await app.folders.getByRole('button', { name: 'Rules', exact: true }).click();
  expect(await check(), 'the rules').toEqual([]);
});

test.describe('on a small screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('a thread covers the list, and closing it returns there', async ({ app }) => {
    await app.open();
    await app.opener(LABELS).click();
    await expect(app.list).toBeHidden();
    await expect(app.details.getByRole('heading', { name: LABELS })).toBeFocused();
    await app.details.getByRole('button', { name: 'Close details' }).click();
    await expect(app.row(LABELS)).toBeVisible();
  });

  test('the folders are behind a button', async ({ app }) => {
    await app.open();
    const menu = app.page.getByRole('button', { name: 'Folders and repositories' });
    await expect(app.folders).toBeHidden();
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await app.page.keyboard.press('Escape');
    await expect(app.folders).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.click();
    await app.folders.getByRole('button', { name: 'Done' }).click();
    await expect(app.folders).toBeHidden();
    await expect(app.list).toContainText('Finished threads');
  });
});
