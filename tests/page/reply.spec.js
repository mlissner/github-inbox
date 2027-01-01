// Commenting, closing and reopening, up to what the server sends to GitHub.
import { inbox, ME } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';
const ONE = 'acme/atlas#1';
const TWO = 'acme/atlas#2';

/** @param {import('./app.js').App} app */
const parts = ({ details, page }) => ({
  box: details.getByRole('textbox', { name: 'Your comment' }),
  /** @param {string} name */
  button: (name) => details.getByRole('button', { name, exact: true }),
  menu: page.getByRole('dialog', { name: 'Close the issue' }),
  problem: details.locator('.problem'),
});

/** Waits until the server has a reply, as the page shows it before that. @param {import('./app.js').App} app @param {string} id */
const arrived = (app, id) =>
  expect.poll(async () => (await app.saved()).replies[id]?.stage).toBe('waiting');

test('a comment is sent once the time to undo is over', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box, button } = parts(app);
  await expect(button('Comment')).toBeDisabled();
  await box.fill('It looks **right** to me.');
  await button('Comment').click();
  await expect(app.message).toContainText('Sending your comment');
  await expect(box).not.toBeEditable();
  // soon it looks done, although it still waits for Undo
  const mine = app.details.getByRole('article').filter({ hasText: 'It looks' });
  await expect(mine).toBeInViewport({ timeout: 3000 });
  await expect(app.message).toContainText('Commented');
  await expect(box).toHaveValue('');
  await expect(button('Undo')).toBeVisible();
  await arrived(app, ONE);
  expect((await app.saved()).sent).toEqual([]);

  const { sent } = await app.arrive({ send: true });
  expect(sent).toEqual([['POST', { body: 'It looks **right** to me.' }]]);
  await expect(button('Undo')).toBeHidden();
  await expect(box).toBeEditable();
  await expect(mine).toHaveCount(1);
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
  await arrived(app, ONE);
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
  // it is gone at once, and the next thread is open, as with Done
  await expect(app.row(LABELS)).toBeHidden();
  await expect(app.details.getByRole('heading', { name: TILES })).toBeFocused();
  await expect(app.message).toContainText('Closed as not planned', { timeout: 3000 });
  await arrived(app, ONE);
  await app.arrive({ send: true });
  await expect(app.row(LABELS)).toBeHidden();
  await app.folders.getByRole('button', { name: 'Done' }).click();
  await app.opener(LABELS).click();
  await expect(app.details).toContainText('Closed as not planned');
  await button('Reopen issue').click();
  await arrived(app, ONE);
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
  await expect(app.row(TILES)).toBeHidden();
  await app.folders.getByRole('button', { name: 'Done' }).click();
  await app.opener(TILES).click();
  await expect(button('Reopen pull request')).toBeVisible();
});

test('undo brings a closed thread back to its place', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  const { box, button } = parts(app);
  await box.fill('Not needed');
  await button('Close with comment').click();
  await expect(app.row(TILES)).toBeHidden();
  await expect(app.details.getByRole('heading', { name: LABELS })).toBeVisible();
  await expect(app.message).toContainText('Closed with your comment', {
    timeout: 3000,
  });
  await app.message.getByRole('button', { name: 'Undo' }).click();
  await expect(app.list.getByRole('listitem').nth(1)).toContainText(TILES);
  await expect(app.details.getByRole('heading', { name: TILES })).toBeVisible();
  await expect(box).toHaveValue('Not needed');
  await expect(button('Close with comment')).toBeEnabled();
  expect((await app.arrive({ send: true })).sent).toEqual([]);
});

test('a double-click closes one pull request only', async ({ app }) => {
  const threads = inbox();
  Object.assign(threads[0], { kind: 'pull', subject: 'pull request' });
  await app.open({ threads });
  await app.opener(LABELS).click();
  await parts(app).button('Close pull request').dblclick();
  await expect(app.row(LABELS)).toBeHidden();
  await expect(app.row(TILES)).toBeVisible();
  await arrived(app, ONE);
  const { sent } = await app.arrive({ send: true });
  expect(sent).toEqual([['PATCH', { state: 'closed' }]]);
});

test('a thread that GitHub does not close comes back', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  await parts(app).button('Close pull request').click();
  await expect(app.row(TILES)).toBeHidden();
  await expect
    .poll(async () => Object.keys((await app.saved()).replies).length)
    .toBe(1);
  await app.arrive({ send: true, refuse: ['PATCH'] });
  await expect(app.row(TILES)).toContainText('Check your reply');
  await expect(app.list).toContainText('The pull request wasn’t closed.');
});

test('a closed thread stays away after a reload, with Undo', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  await parts(app).button('Close pull request').click();
  await expect(app.row(TILES)).toBeHidden();
  await app.page.reload();
  await expect(app.message).toContainText('Closed');
  await expect(app.row(LABELS)).toBeVisible();
  await expect(app.row(TILES)).toBeHidden();
  await app.message.getByRole('button', { name: 'Undo' }).click();
  await expect(app.row(TILES)).toBeVisible();
});

test('the next comment can be written while one is on its way', async ({ app }) => {
  await app.open();
  await app.opener(LABELS).click();
  const { box, button, problem } = parts(app);
  await box.fill('First');
  await button('Comment').click();
  await expect(box).toHaveValue('', { timeout: 3000 });
  await box.fill('Second');
  await expect(button('Comment')).toBeDisabled();
  await expect.poll(async () => (await app.saved()).replies[ONE]?.next).toBe('Second');
  await app.arrive({ send: true, refuse: ['POST'] });
  await expect(problem).toContainText('wasn’t posted');
  await expect(box).toHaveValue('First\n\nSecond');
  await button('Comment').click();
  await expect
    .poll(async () => (await app.arrive({ send: true })).sent.at(-1))
    .toEqual(['POST', { body: 'First\n\nSecond' }]);
});

test('closing right after a comment sends both', async ({ app }) => {
  await app.open();
  await app.opener(TILES).click();
  const { box, button } = parts(app);
  await box.fill('Replaced');
  await button('Comment').click();
  await button('Close pull request').click();
  await expect(app.message).toContainText('Closed with your comment');
  // the closing joins the comment, if that has already left
  await expect.poll(async () => (await app.saved()).replies[TWO]?.move).toBe('close');
  expect((await app.arrive({ send: true })).sent).toEqual([
    ['POST', { body: 'Replaced' }],
    ['PATCH', { state: 'closed' }],
  ]);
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
  await arrived(app, ONE);
  await app.opener(TILES).click();
  await expect(box).toHaveValue('');
  await expect(app.row(LABELS)).toContainText('Sending');
  await app.arrive({ send: true, refuse: ['POST'] });
  await expect(app.row(LABELS)).toContainText('Check your reply');
  await expect(app.list).toContainText(`${LABELS}: Your comment wasn’t posted.`);
  await app.list.getByRole('button', { name: 'Open it' }).click();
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
  await expect(app.thread).toBeVisible();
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

test.describe('while an earlier change is still on its way', () => {
  /** Holds up what the page sends next. @param {import('./app.js').App} app */
  const holdUp = async ({ page }) => {
    /** @type {(value?: unknown) => void} */
    let release = () => {};
    const released = new Promise((resolve) => {
      release = resolve;
    });
    await page.route('**/api/actions', async (route) => {
      await released;
      await route.continue().catch(() => {}); // the page that asked may be gone
    });
    return () => release();
  };

  test('leaving the page right after sending loses nothing', async ({ app }) => {
    await app.open();
    const release = await holdUp(app);
    await app.opener(TILES).click(); // which marks it read
    const { box, button } = parts(app);
    await box.fill('Not needed any more');
    await button('Comment').click();
    await button('Close pull request').click();
    await expect(app.row(TILES)).toBeHidden();
    await app.page.reload();
    release();
    await expect(app.message).toContainText('Closed with your comment');
    expect((await app.arrive({ send: true })).sent).toEqual([
      ['POST', { body: 'Not needed any more' }],
      ['PATCH', { state: 'closed' }],
    ]);
  });

  test('undo keeps it from leaving', async ({ app }) => {
    await app.open();
    const release = await holdUp(app);
    await app.opener(TILES).click();
    const { box, button } = parts(app);
    await box.fill('Too soon');
    await button('Close with comment').click();
    await expect(app.row(TILES)).toBeHidden();
    await app.message.getByRole('button', { name: 'Undo' }).click();
    await expect(app.row(TILES)).toContainText('Draft');
    await expect(box).toHaveValue('Too soon');
    await app.page.reload();
    release();
    await expect(app.row(TILES)).toContainText('Draft');
    expect((await app.arrive({ send: true })).sent).toEqual([]);
    expect((await app.saved()).replies[TWO]).toMatchObject({
      text: 'Too soon',
      stage: 'draft',
    });
  });
});
