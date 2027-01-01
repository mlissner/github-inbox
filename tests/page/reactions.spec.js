// Reactions: who reacted, and adding and taking back your own.
import AxeBuilder from '@axe-core/playwright';
import { inbox, ME } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';
const NORTH = 'Use true north';
const TILES = 'Cache tiles on disk';

/** The sample inbox, with what GitHub needs to know the texts by. */
function threads() {
  const all = inbox();
  for (const [n, item] of all.entries()) {
    item.node_id = `I_${n}`;
    for (const [m, event] of item.events.entries()) {
      if (event.text) event.node_id = `IC_${n}_${m}`;
      for (const note of event.code_comments) note.node_id = `PRRC_${n}_${m}`;
    }
  }
  return all;
}

/** @param {import('./app.js').App} app @param {string | RegExp} about */
const reactionsTo = (app, about) =>
  app.details.getByRole('group', { name: about }).first();

const COMMENT = /Reactions to the comment by ana-lopez/;

test('each text shows who reacted', async ({ app }) => {
  const crowd = Array.from({ length: 30 }, (_, n) => `reader-${n + 1}`);
  await app.open({
    threads: threads(),
    reactions: {
      I_0: { HEART: crowd },
      IC_0_1: { THUMBS_UP: ['ben-okafor', ME], EYES: ['cleo-park'] },
    },
  });
  await app.opener(LABELS).click();
  const comment = reactionsTo(app, COMMENT);
  await expect(comment).toContainText('You and ben-okafor');
  await expect(comment).toContainText('cleo-park');
  await expect(
    comment.getByRole('button', { name: 'thumbs up: You and ben-okafor' }),
  ).toHaveAttribute('aria-pressed', 'true');

  const description = reactionsTo(app, 'Reactions to the description');
  await expect(description).toContainText('reader-1, reader-2 and 28 others');
  await description.getByRole('button', { name: 'React to' }).click();
  await expect(app.page.locator('#pop')).toContainText('reader-20 and 10 others');
  const { violations } = await new AxeBuilder({ page: app.page })
    .include('#pop')
    .include('#thread')
    .analyze();
  expect(violations).toEqual([]);

  const { asked_for_reactions: asked } = await app.saved();
  expect(asked).toEqual([['I_0', 'IC_0_1', 'IC_0_2']]);
});

test('you add a reaction and take it back', async ({ app }) => {
  await app.open({ threads: threads() });
  await app.opener(LABELS).click();
  const comment = reactionsTo(app, COMMENT);
  const add = comment.getByRole('button', { name: 'React to' });
  await add.focus();
  await add.press('Enter');
  const menu = app.page.locator('#pop');
  await expect(menu.getByRole('button')).toHaveCount(8);
  await expect(menu.getByRole('button', { name: 'thumbs up' })).toBeFocused();
  await app.page.keyboard.press('ArrowRight');
  await app.page.keyboard.press('ArrowLeft');
  await app.page.keyboard.press('ArrowLeft');
  await app.page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  const eyes = comment.getByRole('button', { name: 'eyes: You' });
  await expect(eyes).toBeVisible();
  await expect(add).toBeFocused();
  await expect
    .poll(async () => (await app.saved()).sent)
    .toEqual([['addReaction', 'EYES']]);

  await eyes.press('Enter');
  await expect(eyes).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect
    .poll(async () => (await app.saved()).sent.at(-1))
    .toEqual(['removeReaction', 'EYES']);
});

test('you join the reactions of others with a click', async ({ app }) => {
  await app.open({
    threads: threads(),
    reactions: { PRRC_3_0: { ROCKET: ['ana-lopez'] } },
  });
  await app.list.getByRole('button', { name: /^Your threads/ }).click();
  await app.opener(NORTH).click();
  const code = reactionsTo(app, 'Reactions to the comment on src/north.py');
  await code.getByRole('button', { name: 'rocket: ana-lopez' }).click();
  await expect(code).toContainText('You and ana-lopez');
});

test('a failure takes it back and says why', async ({ app }) => {
  await app.open({ threads: threads() });
  await app.opener(LABELS).click();
  const comment = reactionsTo(app, COMMENT);
  await expect.poll(async () => (await app.saved()).asked_for_reactions.length).toBe(1);
  await app.page.route('**/api/react', (route) =>
    route.fulfill({ status: 502, json: { error: 'GitHub refused: no.' } }),
  );
  await comment.getByRole('button', { name: 'React to' }).click();
  await app.page.locator('#pop').getByRole('button', { name: 'heart' }).click();
  await expect(app.message).toHaveText(
    'Your reaction wasn’t added. GitHub refused: no.',
  );
  await expect(comment.getByRole('button')).toHaveCount(1);
});

test('reactions made on GitHub show when you open the thread again', async ({
  app,
}) => {
  await app.open({ threads: threads() });
  await app.opener(LABELS).click();
  await expect.poll(async () => (await app.saved()).asked_for_reactions.length).toBe(1);
  await app.opener(TILES).click();
  await app.arrive({ reactions: { IC_0_1: { LAUGH: ['ben-okafor'] } } });
  await app.opener(LABELS).click();
  await expect(reactionsTo(app, COMMENT)).toContainText('ben-okafor');
});

test('a locked conversation shows reactions and takes none', async ({ app }) => {
  await app.open({
    threads: threads(),
    reactions: { IC_0_1: { HEART: ['ben-okafor'] } },
  });
  await app.arrive({ locked: ['I_0', 'IC_0_1', 'IC_0_2'] });
  await app.opener(LABELS).click();
  await expect(
    reactionsTo(app, COMMENT).getByRole('button', { name: 'heart' }),
  ).toBeDisabled();
  await expect(app.details.getByRole('button', { name: 'React to' })).toHaveCount(0);

  await app.opener(TILES).click();
  await app.arrive({ locked: [] });
  await app.opener(LABELS).click();
  await expect(app.details.getByRole('button', { name: 'React to' })).toHaveCount(3);
});

test('failing to load them can be tried again', async ({ app }) => {
  await app.open({
    threads: threads(),
    reactions: { IC_0_1: { HEART: ['ben-okafor'] } },
  });
  await app.page.route('**/api/reactions', (route) => route.fulfill({ status: 502 }));
  await app.opener(LABELS).click();
  await expect(app.details).toContainText('The reactions could not be loaded.');
  await app.page.unroute('**/api/reactions');
  await app.details.getByRole('button', { name: 'Try again' }).click();
  await expect(reactionsTo(app, COMMENT)).toContainText('ben-okafor');
  await expect(app.details).not.toContainText('could not be loaded');
});
