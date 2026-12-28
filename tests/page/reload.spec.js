// Loading the page again when the app has a newer one.
import { inbox } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const DRIFT = 'Compass drifts near the poles';

test('the page loads again by itself and comes back to the same place', async ({
  app,
}) => {
  await app.open();
  await app.page.getByRole('button', { name: 'Your threads' }).click();
  await app.opener(DRIFT).click();
  await expect(app.details.getByRole('heading', { name: DRIFT })).toBeVisible();
  await app.page.evaluate(() => Object.assign(window, { old: true }));
  const loaded = app.page.waitForEvent('load');
  await app.arrive({ build: 'newer' });
  await loaded;
  await expect(app.details.getByRole('heading', { name: DRIFT })).toBeVisible();
  await expect(app.row(DRIFT)).toBeVisible();
  await expect(app.row(LABELS)).toHaveCount(0);
  expect(await app.page.evaluate(() => 'old' in window)).toBe(false);
  // once is enough
  await app.page.evaluate(() => Object.assign(window, { old: true }));
  await app.arrive({ threads: [inbox()[0]] });
  await app.page.waitForTimeout(1500);
  expect(await app.page.evaluate(() => 'old' in window)).toBe(true);
});

test('it waits while you type, or can still undo', async ({ app }) => {
  await app.open();
  await app.page.evaluate(() => Object.assign(window, { old: true }));
  const waits = async () => {
    await app.page.waitForTimeout(1500);
    expect(await app.page.evaluate(() => 'old' in window)).toBe(true);
  };
  const box = app.page.getByRole('searchbox');
  await box.fill('compass');
  await app.arrive({ build: 'newer' });
  await waits();
  await app.opener(DRIFT).click();
  await app.details.getByRole('button', { name: 'Done' }).click();
  await expect(app.message).toContainText('Marked done');
  await waits();
  await app.page.waitForFunction(() => !('old' in window), null, { timeout: 12_000 });
  await expect(box).toHaveValue('compass');
});

test('a problem with the new version shows above the list', async ({ app }) => {
  await app.open();
  await app.arrive({ notice: 'The version that you checked out can’t start.' });
  await expect(app.page.locator('#notice')).toContainText('can’t start');
});

test('a half-written comment is still there', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const comment = app.details.getByRole('textbox', { name: 'Your comment' });
  await comment.fill('Half a thought');
  await app.page.evaluate(() => Object.assign(window, { old: true }));
  await app.arrive({ build: 'newer' });
  await app.page.waitForTimeout(1500);
  expect(await app.page.evaluate(() => 'old' in window)).toBe(true); // still typing
  await comment.blur();
  await app.page.waitForFunction(() => !('old' in window));
  await expect(comment).toHaveValue('Half a thought');
});
