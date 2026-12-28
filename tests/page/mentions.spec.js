// Suggestions for people and teams while writing a comment.
import AxeBuilder from '@axe-core/playwright';
import { inbox } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';
const PEOPLE = {
  'ana-lopez': 'Ana López',
  'ben-okafor': 'Ben Okafor',
  'cleo-park': 'Cleo Park',
  mapfan: '',
};
const TEAMS = { '/orgs/acme/teams': { maps: 'Map makers' } };

/** @param {import('./app.js').App} app */
async function start(app) {
  await app.open();
  await app.allowMentions(PEOPLE, TEAMS);
  await app.opener(LABELS).click();
  const box = app.details.getByRole('textbox', { name: 'Your comment' });
  const list = app.details.getByRole('listbox', { name: 'People and teams' });
  const options = list.getByRole('option');
  return { box, list, options };
}

test('type, pick with the keyboard, go on writing', async ({ app }) => {
  const { box, list, options } = await start(app);
  await box.pressSequentially('Hi @');
  await expect(options).toHaveText([
    /Ben Okafor\s*@ben-okafor\s*In this thread/,
    /Ana López\s*@ana-lopez\s*In this thread/,
    /Cleo Park\s*@cleo-park/,
    /mapfan/,
    /Map makers\s*@acme\/maps\s*Team/,
  ]);
  await box.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(box).toHaveAttribute('aria-activedescendant', 'mention-1');
  const { violations } = await new AxeBuilder({ page: app.page })
    .include('#pane')
    .analyze();
  expect(violations).toEqual([]);
  await box.press('ArrowUp');
  await box.press('ArrowUp');
  await expect(options.last()).toHaveAttribute('aria-selected', 'true');

  await box.pressSequentially('park');
  await expect(options).toHaveCount(1);
  await box.press('Enter');
  await expect(list).toBeHidden();
  await expect(box).toHaveValue('Hi @cleo-park ');
  await box.pressSequentially('and @maps');
  await box.press('Tab');
  await box.pressSequentially('!');
  await expect(box).toHaveValue('Hi @cleo-park and @acme/maps !');
  await expect
    .poll(async () => (await app.saved()).replies['acme/atlas#1']?.text)
    .toBe('Hi @cleo-park and @acme/maps !');
  expect(await app.askedForPeople()).toBe(1);
});

test('pick with the mouse, in the middle of a text, and undo it', async ({ app }) => {
  const { box, options } = await start(app);
  await box.fill('Ask @be about it');
  for (let i = 0; i < ' about it'.length; i++) await box.press('ArrowLeft');
  await options.filter({ hasText: 'Ben Okafor' }).click();
  await expect(box).toHaveValue('Ask @ben-okafor about it');
  await expect(box).toBeFocused();
  await box.pressSequentially('today ');
  await expect(box).toHaveValue('Ask @ben-okafor today about it');
  for (let i = 0; i < 10; i++) await box.press('Control+z');
  await expect(box).not.toHaveValue(/okafor/);
});

test('Escape closes the list and not the thread', async ({ app }) => {
  const { box, list } = await start(app);
  await box.pressSequentially('@');
  await expect(list).toBeVisible();
  await box.press('Escape');
  await expect(list).toBeHidden();
  await expect(box).toBeFocused();
  await box.pressSequentially('an');
  await expect(list).toBeHidden();
  await box.press('Enter');
  await expect(box).toHaveValue('@an\n');
  await box.pressSequentially('@');
  await expect(list).toBeVisible();
});

test('without a match, keys do what they always do', async ({ app }) => {
  const { box, list } = await start(app);
  await box.pressSequentially('@nobody');
  await expect(list).toBeHidden();
  await box.press('Enter');
  await box.pressSequentially('a@b');
  await expect(list).toBeHidden();
  await expect(box).toHaveValue('@nobody\na@b');
});

test('sending and other threads close the list', async ({ app }) => {
  const { box, list } = await start(app);
  await box.pressSequentially('@');
  await expect(list).toBeVisible();
  await app.opener(TILES).click();
  await expect(list).toBeHidden();
  await box.pressSequentially('@ben');
  await expect(list).toBeVisible();
  await box.press('Control+Enter');
  await expect(box).not.toBeEditable();
  await expect(list).toBeHidden();
});

test('news from GitHub leaves the list alone', async ({ app }) => {
  const { box, options } = await start(app);
  await box.pressSequentially('@');
  await box.press('ArrowDown');
  const [labels] = inbox();
  labels.title = 'Map labels overlap everywhere';
  await app.arrive({ threads: [labels] });
  await expect(app.details).toContainText(labels.title);
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await box.press('Enter');
  await expect(box).toHaveValue('@ana-lopez ');
});

test('people in the thread are there at once, or when GitHub fails', async ({
  app,
}) => {
  const { box, list, options } = await start(app);
  /** @type {() => void} */
  let fail = () => {};
  /** @type {Promise<void>} */
  const failing = new Promise((done) => {
    fail = done;
  });
  await app.page.route('**/api/people?*', async (route) => {
    await failing;
    await route.fulfill({ status: 502, json: { error: 'No' } });
  });
  await box.pressSequentially('@');
  await expect(options).toHaveText([/ben-okafor/, /ana-lopez/]);
  await expect(list.locator('..')).toContainText('Loading the people');
  await box.press('ArrowDown');
  fail();
  await expect(list.locator('..')).toContainText('could not be loaded');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
});
