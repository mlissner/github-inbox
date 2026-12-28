// Commenting, closing and reopening, up to what the server sends to GitHub.
import { inbox, ME } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';
const ONE = 'acme/atlas#1';

/** @param {import('./app.js').App} app */
const parts = ({ details, page }) => ({
  box: details.getByRole('textbox', { name: 'Your comment' }),
  /** @param {string} name */
  button: (name) => details.getByRole('button', { name, exact: true }),
  menu: page.getByRole('dialog', { name: 'Close the issue' }),
  problem: details.locator('.problem'),
});

test('a comment is sent once the time to undo is over', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box, button } = parts(app);
  await expect(button('Comment')).toBeDisabled();
  await box.fill('It looks **right** to me.');
  await button('Comment').click();
  await expect(app.message).toContainText('Sending your comment');
  await expect(box).not.toBeEditable();
  await expect
    .poll(async () => (await app.saved()).replies[ONE]?.stage)
    .toBe('waiting');
  expect((await app.saved()).sent).toEqual([]);

  const { sent } = await app.arrive({ send: true });
  expect(sent).toEqual([['POST', { body: 'It looks **right** to me.' }]]);
  await expect(box).toHaveValue('');
  await expect(box).toBeEditable();
  const mine = app.details.getByRole('article').filter({ hasText: 'It looks' });
  await expect(mine.locator('strong').filter({ hasText: 'right' })).toBeInViewport();
});

test('undo brings the text back to edit', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box, button } = parts(app);
  await box.fill('Too soon');
  await box.press('Control+Enter');
  await button('Undo').click();
  await expect(box).toBeEditable();
  await expect(box).toHaveValue('Too soon');
  expect((await app.arrive({ send: true })).sent).toEqual([]);

  await box.press('Control+Enter');
  await expect(button('Undo')).toBeVisible();
  await app.arrive({ send: true });
  await expect(button('Undo')).toBeHidden();
  await app.message.getByRole('button', { name: 'Undo' }).click();
  await expect(app.message).toContainText('Too late to undo');
});

test('an issue closes for a reason, and reopens', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { button, menu } = parts(app);
  await button('Close issue').click();
  await menu.getByRole('button', { name: 'As not planned' }).click();
  await expect(app.message).toContainText('Closing');
  await expect
    .poll(async () => (await app.saved()).replies[ONE]?.stage)
    .toBe('waiting');
  await app.arrive({ send: true });
  await expect(app.details).toContainText('Closed as not planned');
  await button('Reopen issue').click();
  await expect
    .poll(async () => (await app.saved()).replies[ONE]?.stage)
    .toBe('waiting');
  const { sent } = await app.arrive({ send: true });
  expect(sent).toEqual([
    ['PATCH', { state: 'closed', state_reason: 'not_planned' }],
    ['PATCH', { state: 'open' }],
  ]);
  await expect(button('Close issue')).toBeVisible();
});

test('a pull request closes with a comment', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  const { box, button } = parts(app);
  await box.fill('Not needed any more');
  await button('Close with comment').click();
  await expect(app.message).toContainText('Closing with your comment');
  await expect
    .poll(async () => (await app.arrive({ send: true })).sent)
    .toEqual([
      ['POST', { body: 'Not needed any more' }],
      ['PATCH', { state: 'closed' }],
    ]);
  await expect(button('Reopen pull request')).toBeVisible();
});

test('a merged pull request can only be commented on', async ({ app }) => {
  const threads = inbox();
  threads[1].state = 'merged';
  await app.open({ threads });
  await app.opener(TILES).click();
  const { box, button } = parts(app);
  await expect(box).toBeVisible();
  await expect(button('Close pull request')).toBeHidden();
  await expect(button('Reopen pull request')).toBeHidden();
});

test('what GitHub refuses is kept, and says so wherever you are', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box, button, problem } = parts(app);
  await box.fill('Please try this');
  await button('Comment').click();
  await expect
    .poll(async () => (await app.saved()).replies[ONE]?.stage)
    .toBe('waiting');
  await app.opener(TILES).click();
  await expect(box).toHaveValue('');
  await expect(app.row(LABELS)).toContainText('Sending');
  await app.arrive({ send: true, refuse: ['POST'] });
  await expect(app.row(LABELS)).toContainText('Check your reply');
  await expect(app.list).toContainText(`Your reply to “${LABELS}” ran into a problem.`);
  await app.list.getByRole('button', { name: 'See what happened' }).click();
  await expect(problem).toContainText('Your comment wasn’t posted. You may not have');
  await expect(box).toHaveValue('Please try this');
  await box.fill('');
  await expect(problem).toBeEmpty();
  await expect.poll(async () => (await app.saved()).replies).toEqual({});
});

test('drafts survive other threads and a reload', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box } = parts(app);
  await box.fill('Half a thou');
  await app.opener(TILES).click();
  await expect(box).toHaveValue('');
  await expect(app.row(LABELS)).toContainText('Draft');
  await app.opener(LABELS).click();
  await expect(box).toHaveValue('Half a thou');
  await box.pressSequentially('ght');
  await app.page.reload(); // at once, before the usual save
  await app.opener(LABELS).click();
  await expect(box).toHaveValue('Half a thought');
});

test('typing is left alone while the page changes', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box } = parts(app);
  await box.fill('one three');
  await box.evaluate((/** @type {HTMLTextAreaElement} */ area) =>
    area.setSelectionRange(4, 4),
  );
  const [labels] = inbox();
  labels.title = 'Map labels overlap everywhere';
  for (const letter of 'two ') {
    await box.press(letter === ' ' ? 'Space' : letter);
    labels.version = labels.updated_at = new Date().toISOString();
    await app.arrive({ threads: [labels] });
  }
  await expect(app.details).toContainText(labels.title);
  await expect(box).toHaveValue('one two three');
  await expect(box).toBeFocused();
});

test('shortcuts stay out of the way', async ({ app }) => {
  await app.open();
  await app.page.keyboard.press('j');
  await app.page.keyboard.press('r');
  const { box } = parts(app);
  await expect(box).toBeFocused();
  await app.page.keyboard.type('messy, uz');
  await expect(box).toHaveValue('messy, uz');
  await expect(app.message).toBeEmpty();
  await app.page.keyboard.press('Control+Enter');
  await expect(box).toBeFocused();
  await app.page.keyboard.type('e'); // still in the box, which takes no text now
  await expect(app.row(LABELS)).toBeVisible();
  await app.page.keyboard.press('Escape');
  await expect(app.details.getByRole('heading', { name: LABELS })).toBeFocused();
  await expect(app.details).toBeVisible();
});

test('when the app has stopped, nothing typed is lost', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box, button, problem } = parts(app);
  await app.page.route('**/api/{draft,reply}', (route) => route.abort());
  await box.fill('Still here');
  await button('Comment').click();
  await expect(problem).toContainText('nothing was sent');
  await expect(box).toHaveValue('Still here');
  await app.page.unroute('**/api/{draft,reply}');
  await expect
    .poll(async () => (await app.saved()).replies[ONE]?.text, { timeout: 8000 })
    .toBe('Still here');
});

test('a comment cannot bring its own reply box', async ({ app }) => {
  const threads = inbox();
  threads[0].events[1].text =
    '<form id="reply"><textarea data-focus="reply:text">hacked</textarea>' +
    `<button data-focus="reply:move">Close issue</button></form> @${ME}`;
  app.mayRefuseStyles = true;
  await app.open({ threads });
  await app.opener(LABELS).click();
  const comments = app.details.locator('.md');
  await expect(comments.locator('form, textarea, button, [data-focus]')).toHaveCount(0);
  await expect(app.details.getByRole('textbox')).toHaveCount(1);
});
