// The count on the tab's icon.
import { before, inbox } from '../js/sample.js';
import { expect, test } from './app.js';

/** @import {App} from './app.js' */

const LABELS = 'Map labels overlap at low zoom';
const [MENTION, REVIEW] = inbox().map((thread) => thread.id);

/** @param {App} app @param {string} name */
const expectIcon = (app, name) =>
  expect(app.page.locator('link[rel=icon]')).toHaveAttribute('href', name);

/** More threads that need you. @param {number} n */
const more = (n) =>
  Array.from({ length: n }, (_, i) => ({
    ...inbox()[0],
    id: `acme/atlas#${100 + i}`,
    number: 100 + i,
  }));

test('the icon counts the unread threads that need you', async ({ app }) => {
  await app.open({
    states: { [REVIEW]: { read_at: before({}, new Date().toISOString()) } },
  });
  await expectIcon(app, 'icons/needs-1.svg');
  await app.arrive({ threads: more(3) });
  await expectIcon(app, 'icons/needs-4.svg');
  await app.arrive({ threads: more(120) });
  await expectIcon(app, 'icons/needs-more.svg'); // which says 99+
  const gone = [MENTION, ...more(120).map((thread) => thread.id)];
  await app.arrive({ removed: gone });
  await expectIcon(app, 'icon.svg');
});

test('it follows what you do, and Undo', async ({ app }) => {
  await app.open();
  await expectIcon(app, 'icons/needs-2.svg');
  await app.row(LABELS).hover();
  await app.row(LABELS).getByRole('button', { name: 'Done' }).click();
  await expectIcon(app, 'icons/needs-1.svg');
  await app.message.getByRole('button', { name: 'Undo' }).click();
  await expectIcon(app, 'icons/needs-2.svg');
  await app.opener(LABELS).click(); // which reads it
  await expectIcon(app, 'icons/needs-1.svg');
});

test('it is about the whole inbox, whatever the list shows', async ({ app }) => {
  await app.open();
  await app.list.getByRole('button', { name: 'PRs' }).click();
  await expect(app.list.getByRole('listitem')).toHaveCount(1);
  await expectIcon(app, 'icons/needs-2.svg');
  await app.folders.getByRole('button', { name: 'compass' }).click();
  await app.page.getByRole('searchbox').fill('nothing like this');
  await expect(app.list).toContainText('No matches');
  await expectIcon(app, 'icons/needs-2.svg');
});

test('it stays when the next one cannot be loaded, and catches up later', async ({
  app,
}) => {
  await app.open();
  await expectIcon(app, 'icons/needs-2.svg');
  await app.page.route('**/icons/needs-3.svg', (route) => route.abort());
  const refused = app.page.waitForEvent('requestfailed');
  await app.arrive({ threads: more(1) });
  await refused;
  await expect(app.list.getByRole('listitem')).toHaveCount(3);
  await expectIcon(app, 'icons/needs-2.svg');
  await app.page.unroute('**/icons/needs-3.svg');
  await app.list.getByRole('button', { name: 'Issues' }).click(); // any drawing
  await expectIcon(app, 'icons/needs-3.svg');
});
