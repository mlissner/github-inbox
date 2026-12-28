// The comments that a thread leaves out: how many, where they go, and getting them.
import { before, event, inbox } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const ID = 'acme/atlas#1';

/**
 * A thread that leaves out this many comments, one a day.
 *
 * @param {number} count
 * @param {string} [name]
 */
function leavingOut(count, name = 'Old comment') {
  const now = new Date().toISOString();
  const events = Array.from({ length: count }, (_, i) =>
    event('comment', before({ days: 20 + count - i }, now), {
      text: `${name} ${i + 1}.`,
    }),
  );
  const [thread] = inbox();
  thread.earlier = { count, bots: 0, last_at: events.at(-1)?.at ?? '' };
  thread.events.splice(
    1,
    0,
    event('comment', before({ days: 18 }, now), {
      context: true,
      text: 'The last one.',
    }),
  );
  return { threads: [thread], earlier: { [ID]: events } };
}

/** @param {import('./app.js').App} app */
const spoken = (app) => app.details.locator('article .md').allTextContents();

const RECENT = [
  'The last one.',
  'I see it on my phone too.',
  '@sam-reader could you check this on your screen?',
];

test('they open where they belong', async ({ app }) => {
  await app.open(leavingOut(3));
  await app.opener(LABELS).click();
  const line = app.details.getByText('3 earlier comments', { exact: true });
  await expect(line).toBeVisible();
  await expect(app.details).not.toContainText('Old comment');

  await line.click();
  await expect(app.details.getByText('Old comment 1.')).toBeVisible();
  const texts = (await spoken(app)).map((text) => text.trim());
  expect(texts).toEqual([
    'Old comment 1.',
    'Old comment 2.',
    'Old comment 3.',
    ...RECENT,
  ]);

  await line.click();
  await expect(app.details.getByText('Old comment 1.')).toBeHidden();
});

test('there is no line without any', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  await expect(app.details).toContainText('I see it on my phone too.');
  await expect(app.details).not.toContainText('earlier comment');
});

test('many are shown in steps, the newest first', async ({ app }) => {
  await app.open(leavingOut(120));
  await app.opener(LABELS).click();
  await app.details.getByText('120 earlier comments').click();
  await expect(app.details.getByText(/Old comment/)).toHaveCount(50);
  await expect(app.details.getByText('Old comment 71.')).toBeVisible();
  await app.details.getByRole('button', { name: 'Show 50 more of the 70' }).click();
  await expect(app.details.getByText(/Old comment/)).toHaveCount(100);
  await app.details.getByRole('button', { name: 'Show the 20 before these' }).click();
  await expect(app.details.getByText(/Old comment/)).toHaveCount(120);
  await expect(app.details.getByRole('button', { name: /before these/ })).toHaveCount(
    0,
  );
});

test('they stay open, and up to date, when the thread changes', async ({ app }) => {
  await app.open(leavingOut(2));
  await app.opener(LABELS).click();
  await app.details.getByText('2 earlier comments').press('Enter');
  await expect(app.details.getByText('Old comment 2.')).toBeVisible();
  await app.arrive(leavingOut(3, 'Edited comment'));
  await expect(app.details.getByText('Edited comment 3.')).toBeVisible();
  await expect(app.details.getByText('3 earlier comments')).toBeFocused();
  await expect(app.details).not.toContainText('Old comment');
});

test('a failure can be tried again', async ({ app }) => {
  // read already: marking it read would change the thread, which also tries again
  const states = { [ID]: { read_at: new Date().toISOString() } };
  await app.open({ ...leavingOut(2), states });
  await app.opener(LABELS).click();
  await app.page.route('**/api/earlier*', (route) => route.fulfill({ status: 500 }));
  await app.details.getByText('2 earlier comments').click();
  await expect(app.details).toContainText('These could not be loaded.');
  await app.page.unroute('**/api/earlier*');
  await app.details.getByRole('button', { name: 'Try again' }).click();
  await expect(app.details.getByText('Old comment 2.')).toBeVisible();
  await expect(app.details).not.toContainText('could not be loaded');
});
