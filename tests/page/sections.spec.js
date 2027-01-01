// Going on to the next section when one is finished.
import { event, inbox } from '../js/sample.js';
import { expect, test } from './app.js';

/** @import {App} from './app.js' */

const LABELS = 'Map labels overlap at low zoom'; // an issue that needs you
const TILES = 'Cache tiles on disk'; // a pull request that needs you
const DRIFT = 'Compass drifts near the poles'; // an issue of yours
const NORTH = 'Use true north'; // a pull request of yours
const DOCS = 'Document the projection list'; // an issue you watch
const [labels, tiles, drift, north, docs] = inbox();

/** @param {App} app @param {string} name */
const section = (app, name) =>
  app.page.getByRole('group', { name: 'Inbox sections' }).getByRole('button', { name });
/** @param {App} app @param {string} name */
const isAt = (app, name) =>
  expect(section(app, name)).toHaveAttribute('aria-pressed', 'true');
/** @param {App} app @param {string} title */
const isOpen = (app, title) =>
  expect(app.details.getByRole('heading', { name: title })).toBeVisible();
/** From its row. @param {App} app @param {string} title */
const finish = async (app, title) => {
  await app.row(title).hover();
  await app.row(title).getByRole('button', { name: /^Done/ }).click();
};
/** @param {App} app */
const undo = (app) => app.message.getByRole('button', { name: 'Undo' }).click();

test('finishing each section leads to the next, and ends at All', async ({ app }) => {
  await app.open();
  await finish(app, LABELS);
  await isAt(app, 'Needs you');
  await finish(app, TILES);
  await isAt(app, 'Your threads');
  await expect(app.message).toContainText('Marked done. Now showing Your threads.');
  await finish(app, DRIFT);
  await finish(app, NORTH);
  await isAt(app, 'Watching');
  await finish(app, DOCS);
  await isAt(app, 'All');
  await expect(app.list).toContainText('All clear');
});

test('sections with nothing in them are skipped', async ({ app }) => {
  await app.open({ threads: [labels, docs] });
  await finish(app, LABELS);
  await isAt(app, 'Watching');
});

test('from an open thread, the first one of the next section opens', async ({
  app,
}) => {
  await app.open({ threads: [labels, drift, north] });
  await app.opener(LABELS).click();
  await app.page.keyboard.press('e');
  await isAt(app, 'Your threads');
  await isOpen(app, NORTH);
  await expect(section(app, 'Your threads')).toContainText('1 unread');
  await app.page.keyboard.press('e');
  await isOpen(app, DRIFT);
  await app.page.goBack();
  await expect(app.details).toBeHidden();
  await isAt(app, 'Your threads');
});

test('the button in the thread keeps the focus', async ({ app }) => {
  await app.open({ threads: [labels, drift] });
  await app.opener(LABELS).click();
  const done = app.details.getByRole('button', { name: 'Done' });
  await done.press('Enter');
  await isOpen(app, DRIFT);
  await expect(done).toBeFocused();
});

test('from the list, no thread opens, and a second key does nothing', async ({
  app,
}) => {
  await app.open({ threads: [labels, drift, north] });
  await app.opener(LABELS).focus();
  await app.page.keyboard.press('e');
  await isAt(app, 'Your threads');
  await expect(app.details).toBeHidden();
  await expect(app.list).toBeFocused();
  await expect(app.list).toHaveCSS('outline-style', 'none'); // no ring around it all
  await app.page.keyboard.press('e');
  await expect(app.list.getByRole('listitem')).toHaveCount(2);
  await expect(section(app, 'Your threads')).toContainText('2 unread');
  await app.page.keyboard.press('j');
  await isOpen(app, NORTH);
});

test('where a thread would cover the list, the list shows', async ({ app }) => {
  await app.page.setViewportSize({ width: 390, height: 800 });
  await app.open({ threads: [labels, drift] });
  await app.opener(LABELS).click();
  await app.details.getByRole('button', { name: 'Done' }).click();
  await isAt(app, 'Your threads');
  await expect(app.details).toBeHidden();
  await undo(app);
  await isOpen(app, LABELS);
});

test('undo leaves a thread open that you picked', async ({ app }) => {
  await app.open({ threads: [labels, drift, north] });
  await app.opener(LABELS).click();
  await app.page.keyboard.press('e');
  await isOpen(app, NORTH);
  await app.opener(DRIFT).click();
  await undo(app);
  await isAt(app, 'Needs you');
  await isOpen(app, DRIFT);
});

test('snooze, unsubscribe and several at once count too', async ({ app }) => {
  await app.open();
  await app.page.getByLabel('Select all in this list').check();
  await app.page.keyboard.press('e');
  await isAt(app, 'Your threads');
  await app.page.getByLabel('Select all in this list').check();
  await app.page.keyboard.press('m');
  await isAt(app, 'Watching');
  await app.opener(DOCS).click();
  await app.page.keyboard.press('s');
  await app.page.getByRole('button', { name: 'Tomorrow' }).click();
  await isAt(app, 'All');
});

test('undo goes back to the section and the thread', async ({ app }) => {
  await app.open({ threads: [labels, drift] });
  await app.opener(LABELS).click();
  await app.page.keyboard.press('e');
  await isAt(app, 'Your threads');
  await undo(app);
  await isAt(app, 'Needs you');
  await expect(app.row(LABELS)).toBeVisible();
  await isOpen(app, LABELS);
});

test('undo leaves you where you went in the meantime', async ({ app }) => {
  await app.open({ threads: [labels, drift, docs] });
  await finish(app, LABELS);
  await isAt(app, 'Your threads');
  await section(app, 'Watching').click();
  await undo(app);
  await expect(section(app, 'Needs you')).toContainText('1 unread');
  await isAt(app, 'Watching');
});

test('closing the last one moves on, and undo returns to it', async ({ app }) => {
  await app.open({ threads: [tiles, north] });
  await app.opener(TILES).click();
  await app.details.getByRole('button', { name: 'Close pull request' }).click();
  await isAt(app, 'Your threads');
  await isOpen(app, NORTH);
  await expect(app.details.locator('h2')).toBeFocused();
  await expect(app.message).toContainText('Closed. Now showing Your threads.');
  await undo(app);
  await isAt(app, 'Needs you');
  await isOpen(app, TILES);
});

for (const place of /** @type {const} */ (['message', 'details'])) {
  test(`a comment that finishes a section keeps its thread open, undo in the ${place}`, async ({
    app,
  }) => {
    await app.open({ threads: [labels, drift] });
    await app.opener(LABELS).click();
    const box = app.details.getByRole('textbox', { name: 'Your comment' });
    await box.fill('Looks fine here');
    await app.details.getByRole('button', { name: 'Comment', exact: true }).click();
    await isAt(app, 'Your threads');
    await expect(app.message).toContainText('Commented. Now showing Your threads.');
    await isOpen(app, LABELS);
    await expect(box).toBeFocused();
    await app[place].getByRole('button', { name: 'Undo' }).click();
    await isAt(app, 'Needs you');
    await isOpen(app, LABELS);
    await expect(app.row(LABELS)).toBeVisible();
    await expect(box).toHaveValue('Looks fine here');
  });
}

test('a section is not finished while the filter hides something in it', async ({
  app,
}) => {
  await app.open();
  const type = app.list.getByRole('group', { name: 'Types to show' });
  await type.getByRole('button', { name: 'PRs' }).click();
  await finish(app, TILES);
  await isAt(app, 'Needs you');
  await expect(app.list).toContainText('The filter hides 1 more thread.');
  await app.list.getByRole('button', { name: 'Show all types' }).click();
  await finish(app, LABELS);
  await isAt(app, 'Your threads');
});

test('the next section has something that the filter shows', async ({ app }) => {
  await app.open({ threads: [tiles, drift, { ...docs, kind: 'pull' }] });
  const type = app.list.getByRole('group', { name: 'Types to show' });
  await type.getByRole('button', { name: 'PRs' }).click();
  await finish(app, TILES);
  await isAt(app, 'Watching');
});

test('a search that runs out does not move you', async ({ app }) => {
  await app.open();
  await app.page.getByRole('searchbox').fill('labels');
  await expect(app.list.getByRole('listitem')).toHaveCount(1);
  await section(app, 'Needs you').click();
  await finish(app, LABELS);
  await expect(app.list).toContainText('No matches');
  await isAt(app, 'Needs you');
});

test('in a repository, its sections follow each other', async ({ app }) => {
  await app.open({ threads: [labels, drift, { ...north, repo: labels.repo }] });
  await app.folders.getByRole('button', { name: 'atlas' }).click();
  await section(app, 'Needs you').click();
  await finish(app, LABELS);
  await isAt(app, 'Your threads');
  await expect(app.list.locator('.about')).toHaveText('atlas, 1 thread');
});

test('an empty section stays when you open it, or news empties it', async ({ app }) => {
  await app.open({ threads: [labels, docs] });
  await section(app, 'Your threads').click();
  await expect(app.list).toContainText('All clear');
  await isAt(app, 'Your threads');
  await section(app, 'Needs you').click();
  await app.arrive({ removed: [labels.id] });
  await expect(app.list).toContainText('Nothing is waiting on you');
  await isAt(app, 'Needs you');
});

test('back returns to the finished section, and stays there', async ({ app }) => {
  await app.open({ threads: [labels, drift] });
  await finish(app, LABELS);
  await isAt(app, 'Your threads');
  await app.page.goBack();
  await isAt(app, 'Needs you');
  await expect(app.list).toContainText('Nothing is waiting on you');
  await app.arrive({
    threads: [{ ...docs, events: [event('opened_issue', new Date().toISOString())] }],
  });
  await expect(section(app, 'Watching')).toContainText('1 unread');
  await isAt(app, 'Needs you');
  await app.page.goForward();
  await isAt(app, 'Your threads');
});
