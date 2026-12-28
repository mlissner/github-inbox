// Showing pull requests apart from issues, or together with them.
import { before, event, inbox, item } from '../js/sample.js';
import { expect, test } from './app.js';

/** @import {App} from './app.js' */

const LABELS = 'Map labels overlap at low zoom'; // an issue
const TILES = 'Cache tiles on disk'; // a pull request, in the same section
const DRIFT = 'Compass drifts near the poles'; // an issue
const NORTH = 'Use true north'; // a pull request

const release = () => {
  const at = before({ hours: 2 }, new Date().toISOString());
  return item({
    id: 'acme/globe#n9',
    repo: 'acme/globe',
    number: null,
    kind: 'release',
    subject: 'release',
    title: 'Globe 2.0',
    state: '',
    events: [event('other', at)],
  });
};

/** @param {App} app */
const types = (app) => app.list.getByRole('group', { name: 'Types to show' });
/** @param {App} app @param {string} name */
const type = (app, name) => types(app).getByRole('button', { name });
/** @param {App} app @param {string} name */
const section = (app, name) =>
  app.list.getByRole('group', { name: 'Inbox sections' }).getByRole('button', { name });

test('pull requests and issues show apart or together', async ({ app }) => {
  await app.open();
  const rows = app.list.getByRole('listitem');
  await expect(type(app, 'All types')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(2);
  await type(app, 'PRs').click();
  await expect(type(app, 'PRs')).toHaveAttribute('aria-pressed', 'true');
  await expect(type(app, 'PRs')).toBeFocused();
  await expect(rows).toHaveCount(1);
  await expect(app.row(TILES)).toBeVisible();
  await type(app, 'Issues').click();
  await expect(rows).toHaveCount(1);
  await expect(app.row(LABELS)).toBeVisible();
  await type(app, 'All types').click();
  await expect(rows).toHaveCount(2);
});

test('the counts follow the filter, and the page says what it hides', async ({
  app,
}) => {
  await app.open();
  await section(app, 'All').click();
  await expect(section(app, 'All')).toHaveText('All5 unread');
  await expect(app.list).not.toContainText('The filter hides');
  await type(app, 'PRs').click();
  await expect(app.list.locator('.about')).toHaveText('2 PRs');
  await expect(section(app, 'All')).toHaveText('All2 unread');
  await expect(section(app, 'Needs you')).toHaveText('Needs you1 unread');
  await expect(section(app, 'Watching')).toHaveText('Watching');
  await expect(app.list).toContainText('The filter hides 3 more threads.');
  // the sidebar is about the whole inbox
  await expect(app.folders.getByRole('button', { name: 'Inbox' })).toHaveText(
    'Inbox5 unread',
  );
  await app.list.getByRole('button', { name: 'Show all types' }).click();
  await expect(app.list.getByRole('listitem')).toHaveCount(5);
  await expect(type(app, 'All types')).toHaveAttribute('aria-pressed', 'true');
});

test('an empty list says that the filter is why', async ({ app }) => {
  await app.open();
  await type(app, 'PRs').click();
  await section(app, 'Watching').click();
  await expect(app.list).toContainText('No PRs here');
  await expect(app.list).toContainText('The filter hides 1 more thread.');
  await app.page.getByRole('searchbox').fill('reproduce');
  await expect(app.list).toContainText('No matching PRs');
  await app.page.getByRole('searchbox').fill('nothing like this');
  await expect(app.list).toContainText('No matches');
  await expect(app.list).not.toContainText('The filter hides');
});

test('keys and Done stay within the filter', async ({ app }) => {
  await app.open();
  await section(app, 'All').click();
  await type(app, 'PRs').click();
  await app.page.keyboard.press('j');
  await expect(app.details.getByRole('heading', { name: TILES })).toBeVisible();
  await app.page.keyboard.press('j');
  await expect(app.details.getByRole('heading', { name: NORTH })).toBeVisible();
  await app.page.keyboard.press('k');
  await app.page.keyboard.press('e');
  await expect(app.details.getByRole('heading', { name: NORTH })).toBeVisible();
  await app.page.keyboard.press('e');
  await expect(app.details).toBeHidden();
  await expect(app.list).toContainText('No PRs here');
});

test('other types have their own choice, when there are any', async ({ app }) => {
  await app.open();
  await expect(types(app).getByRole('button')).toHaveText([
    'All types',
    'PRs',
    'Issues',
  ]);
  await app.arrive({ threads: [release()] });
  await type(app, 'Other').click();
  await section(app, 'All').click();
  await expect(app.list.getByRole('listitem')).toHaveCount(1);
  await expect(app.row('Globe 2.0')).toBeVisible();
  // the choice that is on never disappears
  await app.arrive({ removed: ['acme/globe#n9'] });
  await expect(app.list).toContainText('No others here');
  await expect(type(app, 'Other')).toHaveAttribute('aria-pressed', 'true');
});

test('the filter holds in other folders and repositories, and for next time', async ({
  app,
}) => {
  await app.open();
  await type(app, 'Issues').click();
  await app.folders.getByRole('button', { name: 'compass' }).click();
  await expect(app.list.getByRole('listitem')).toHaveCount(1);
  await expect(app.list.locator('.about')).toHaveText('compass, 1 issue');
  await expect(app.row(DRIFT)).toBeVisible();
  await app.folders.getByRole('button', { name: 'Hidden by rules' }).click();
  await expect(app.list).toContainText('No issues here');
  await expect(app.list).toContainText('The filter hides 1 more thread.');
  await app.page.reload();
  await expect(type(app, 'Issues')).toHaveAttribute('aria-pressed', 'true');
});

test('the page opens at a section with something that the filter shows', async ({
  app,
}) => {
  const [labels, , , north] = inbox();
  await app.open({ threads: [labels, north] });
  await type(app, 'PRs').click();
  await app.page.evaluate(() => sessionStorage.clear()); // a new visit
  const again = await app.page.context().newPage();
  await again.goto(new URL('/', app.page.url()).href);
  await expect(again.getByRole('button', { name: 'Your threads' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(again.getByRole('listitem')).toHaveCount(1);
});

test('the filter fits on one line, however narrow the list', async ({ app }) => {
  await app.open({ threads: [...inbox(), release()] });
  await section(app, 'All').click();
  await type(app, 'PRs').click();
  const bar = app.list.locator('.bar');
  const fits = async () => {
    for (const width of [1360, 1100, 830]) {
      await app.page.setViewportSize({ width, height: 820 });
      // a redraw replaces the bar, and one that was just replaced has no size
      await expect
        .poll(async () => (await bar.boundingBox())?.height, `at ${width}px`)
        .toBeLessThan(50);
      for (const part of [bar, bar.locator('.about')])
        await expect
          .poll(() => part.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBe(0);
      for (const button of await bar.getByRole('button').all())
        await expect(button).toBeInViewport({ ratio: 1 });
    }
  };
  await app.opener(TILES).click();
  await fits();
  await app.page.setViewportSize({ width: 1360, height: 820 });
  await app.folders.getByRole('button', { name: 'atlas' }).click();
  await app.opener(TILES).click();
  await fits();
});
