// The main things a person does on the page.
import { markAfter } from '../../src/github_inbox/web/js/marks.js';
import { before, event, inbox, item, ME } from '../js/sample.js';
import { expect, test } from './app.js';

/** @import {Action} from '../../src/github_inbox/web/js/marks.js' */

const LABELS = 'Map labels overlap at low zoom';
const TILES = 'Cache tiles on disk';
const DRIFT = 'Compass drifts near the poles';
const ONE = 'acme/atlas#1';
const TWO = 'acme/atlas#2';

test.describe('reading', () => {
  test('each row says who did what, with their words', async ({ app }) => {
    await app.open();
    await expect(app.row(LABELS)).toContainText(
      `ben-okafor mentioned you: @${ME} could you check this on your screen?`,
    );
    await expect(app.row(LABELS)).toContainText('Also: 1 more comment from ana-lopez');
    await expect(app.row(TILES)).toContainText('ben-okafor asked for your review');
  });

  test('sections split the inbox', async ({ app }) => {
    await app.open();
    await expect(app.list.getByRole('listitem')).toHaveCount(2);
    await app.page.getByRole('button', { name: 'Your threads' }).click();
    await expect(app.row(DRIFT)).toBeVisible();
    await app.page.getByRole('button', { name: 'Watching' }).click();
    await expect(app.row('Document the projection list')).toBeVisible();
  });

  test('opening a thread shows the reason and the comments, and marks it read', async ({
    app,
  }) => {
    await app.open();
    await app.opener(LABELS).click();
    await expect(app.details.getByRole('heading', { name: LABELS })).toBeVisible();
    await expect(app.details).toContainText('ben-okafor mentioned you on');
    await expect(app.details).toContainText(
      'You’re connected because you were mentioned.',
    );
    await expect(app.details.locator('mark')).toHaveText(`@${ME}`);
    await expect(app.details.getByText('New', { exact: true })).toHaveCount(2);
    await expect(app.opener(LABELS)).not.toContainText('Unread');
    await expect
      .poll(async () => (await app.saved()).states[ONE].read_until)
      .toBeTruthy();
    await expect(app.details.getByText('New', { exact: true })).toHaveCount(2);
  });

  test('the description comes before the comments', async ({ app }) => {
    await app.open();
    await app.opener(LABELS).click();
    await expect(app.details.getByText('Labels collide')).toBeVisible();
    await expect(app.details).toContainText(
      /Description by ben-okafor.*Labels collide.*I see it on my phone.*could you check/s,
    );
  });

  test('a long description starts folded, unless it is the news', async ({ app }) => {
    const [labels, , , , globe] = inbox();
    labels.description = `Start of it. ${'More of it. '.repeat(100)}\n\nThe very end.`;
    globe.description = labels.description;
    await app.open({ threads: [labels, globe] });
    await app.opener(LABELS).click();
    const end = app.details.getByText('The very end.', { exact: true });
    await expect(app.details.locator('.preview')).toContainText('Start of it.');
    await expect(end).toBeHidden();
    await expect(app.details.getByText('could you check this')).toBeInViewport();
    await app.details.getByText('Description by').click();
    await expect(end).toBeVisible();
    await expect(app.details.locator('.preview')).toBeHidden();
    await app.page.getByRole('button', { name: 'Watching' }).click();
    await app.opener(globe.title).click();
    await expect(end).toBeVisible();
  });

  test('comments on code show the file and the lines', async ({ app }) => {
    await app.open();
    await app.page.getByRole('button', { name: 'Your threads' }).click();
    await app.opener('Use true north').click();
    await expect(
      app.details.getByRole('link', { name: 'src/north.py, line 12' }),
    ).toBeVisible();
    await expect(app.details).toContainText('Is this in degrees?');
  });

  test('a thread that GitHub says little about still gives its reason', async ({
    app,
  }) => {
    const at = before({ hours: 1 }, new Date().toISOString());
    const bare = item({
      id: 'acme/vault#n5',
      repo: 'acme/vault',
      number: null,
      kind: 'other',
      subject: 'discussion',
      title: 'Where to keep old maps',
      state: '',
      author: '',
      created_at: '',
      relations: ['mentioned'],
      events: [event('mention', at, { actor: 'Someone' })],
    });
    await app.open({ threads: [bare] });
    await expect(app.row(bare.title)).toContainText('Someone mentioned you');
    await app.opener(bare.title).click();
    await expect(app.details).toContainText('GitHub gives only the title and reason');
    await expect(app.details).not.toContainText('Opened by');
  });

  test('search looks in comments, across the sections', async ({ app }) => {
    await app.open();
    await app.page.getByRole('searchbox').fill('reproduce');
    await expect(app.list.getByRole('listitem')).toHaveCount(1);
    await expect(app.row(DRIFT)).toBeVisible();
    await app.page.getByRole('searchbox').fill('nothing like this');
    await expect(app.list).toContainText('No matches');
  });

  test('a repository can be picked by itself', async ({ app }) => {
    await app.open();
    const compass = app.folders.getByRole('button', { name: 'compass 2 unread' });
    await compass.click();
    await expect(compass).toHaveAttribute('aria-current', 'page');
    await expect(app.list.getByRole('listitem')).toHaveCount(2);
    await compass.click();
    await expect(app.list.getByRole('listitem')).toHaveCount(5);
  });

  test('no count stands without its unit', async ({ app }) => {
    await app.open({
      states: { [ONE]: { unsubscribed_at: new Date().toISOString() } },
    });
    for (const count of await app.folders.locator('small').allTextContents()) {
      expect(count).toMatch(/^$|^read$|^\d+ (unread|threads?)$/);
    }
  });

  test('a long list is shown in steps', async ({ app }) => {
    const threads = Array.from({ length: 130 }, (_, i) => {
      const at = before({ minutes: i + 1 }, new Date().toISOString());
      return item({
        id: `acme/atlas#${i}`,
        number: i,
        title: `Thread ${i}`,
        events: [event('opened_issue', at)],
      });
    });
    await app.open({ threads });
    await expect(app.list.getByRole('listitem')).toHaveCount(100);
    await app.page.getByRole('button', { name: 'Show more, 30 left' }).click();
    await expect(app.list.getByRole('listitem')).toHaveCount(130);
  });
});

test.describe('acting', () => {
  test('done moves a thread away and opens the next; undo brings it back', async ({
    app,
  }) => {
    await app.open();
    await app.opener(LABELS).click();
    await app.details.getByRole('button', { name: 'Done' }).click();
    await expect(app.row(LABELS)).toHaveCount(0);
    await expect(app.details.getByRole('heading', { name: TILES })).toBeVisible();
    await expect
      .poll(async () => (await app.saved()).states[ONE].done_until)
      .toBeTruthy();
    await app.message.getByRole('button', { name: 'Undo' }).click();
    await expect(app.row(LABELS)).toBeVisible();
    await expect.poll(async () => (await app.saved()).states[ONE].done_until).toBe('');
  });

  test('the buttons on a row act without opening it', async ({ app }) => {
    await app.open();
    await app.row(LABELS).hover();
    await app.page.getByRole('button', { name: `Unsubscribe: ${LABELS}` }).click();
    await expect(app.message).toContainText('Unsubscribed');
    await expect(app.thread).toBeHidden();
    await app.folders.getByRole('button', { name: 'Unsubscribed 1 thread' }).click();
    await app.opener(LABELS).click();
    await app.details.getByRole('button', { name: 'Subscribe again' }).click();
    await expect
      .poll(async () => (await app.saved()).states[ONE].unsubscribed_at)
      .toBe('');
  });

  test('snooze offers its presets and says when the thread returns', async ({
    app,
  }) => {
    await app.page.clock.setFixedTime(new Date('2026-12-24T15:00:00Z')); // a Thursday
    await app.open({ threads: inbox('2026-12-24T15:00:00Z') });
    await app.opener(LABELS).click();
    await app.details.getByRole('button', { name: 'Snooze' }).click();
    const menu = app.page.getByRole('dialog', { name: 'Snooze until' });
    for (const [label, time] of [
      ['Tomorrow', 'Fri, Dec 25'],
      ['In three days', 'Sun, Dec 27'],
      ['In seven days', 'Thu, Dec 31'],
      ['Next week', 'Mon, Dec 28'],
      ['In two weeks', 'Thu, Jan 7'],
      ['In one month', 'Sun, Jan 24'],
    ]) {
      await expect(menu.getByRole('button', { name: label })).toContainText(time);
    }
    await menu.getByRole('button', { name: 'Next week' }).click();
    await expect(app.message).toContainText('Snoozed until Mon, Dec 28');
    await expect
      .poll(async () => (await app.saved()).states[ONE].snoozed_until)
      .toBe('2026-12-28T13:00:00Z');
    await app.folders.getByRole('button', { name: 'Snoozed 1 thread' }).click();
    await expect(app.row(LABELS)).toContainText('Back Mon, Dec 28');
  });

  test('a snooze can end at any time you pick, but not in the past', async ({
    app,
  }) => {
    await app.open();
    await app.opener(LABELS).click();
    await app.details.getByRole('button', { name: 'Snooze' }).click();
    const menu = app.page.getByRole('dialog', { name: 'Snooze until' });
    await menu.getByLabel('Snooze until').fill('2020-01-01T10:00');
    await menu.getByRole('button', { name: 'Set' }).click();
    await expect(app.message).toContainText('Pick a time in the future');
    await menu.getByLabel('Snooze until').fill('2099-01-01T10:00');
    await menu.getByRole('button', { name: 'Set' }).click();
    await expect
      .poll(async () => (await app.saved()).states[ONE].snoozed_until)
      .toBe('2099-01-01T15:00:00Z');
  });

  test('a snoozed thread comes back while the page is open', async ({ app }) => {
    await app.page.clock.install();
    const now = Date.now();
    const at = (/** @type {number} */ ms) => new Date(now + ms).toISOString();
    await app.open({
      states: {
        [ONE]: {
          snoozed_until: at(90e3),
          snoozed_at: at(-1000),
          read_at: at(-1000),
        },
      },
    });
    await expect(app.row(TILES)).toBeVisible();
    await expect(app.row(LABELS)).toHaveCount(0);
    await app.page.clock.runFor(150e3);
    await expect(app.row(LABELS)).toContainText('back in the inbox');
  });

  test('several threads at once', async ({ app }) => {
    await app.open();
    await app.page.getByLabel('Select all in this list').check();
    await expect(app.list).toContainText('2 selected');
    await app.page.locator('.bar').getByRole('button', { name: 'Done' }).click();
    await expect(app.message).toContainText('Marked done, 2 threads');
    await expect(app.row(LABELS)).toHaveCount(0);
    await expect(app.row(TILES)).toHaveCount(0);
    await expect
      .poll(async () => {
        const { states } = await app.saved();
        return Boolean(states[ONE].done_until && states[TWO].done_until);
      })
      .toBe(true);
  });

  test('sync now asks for a sync', async ({ app }) => {
    await app.open();
    await app.page.getByRole('button', { name: 'Sync Now' }).click();
    await expect.poll(async () => (await app.saved()).sync_asked).toBe(true);
  });
});

test.describe('rules', () => {
  test('a rule hides threads at once, and is undone from the message', async ({
    app,
  }) => {
    await app.open();
    await app.opener(LABELS).click();
    await app.details.getByRole('button', { name: 'Adjust rule' }).last().click();
    const menu = app.page.getByRole('dialog', { name: 'Rules in atlas' });
    await menu.getByRole('button', { name: 'Off' }).first().click();
    await expect(app.message).toContainText('You are mentioned in atlas: off');
    await expect
      .poll(async () => (await app.saved()).rules.repos)
      .toEqual({ 'acme/atlas': { mention: 'off' } });
    await app.message.getByRole('button', { name: 'Undo' }).click();
    await expect
      .poll(async () => (await app.saved()).rules.repos['acme/atlas'].mention)
      .toBe('all');
  });

  test('a repository can differ from the defaults, and go back', async ({ app }) => {
    await app.open();
    await app.folders.getByRole('button', { name: 'Rules', exact: true }).click();
    const issues = app.list.getByRole('group', { name: 'New issues' });
    await issues.getByRole('button', { name: 'Off' }).click();
    await app.page.getByLabel('Repository').selectOption('acme/globe');
    await expect(issues.getByRole('button', { name: 'Off' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await issues.getByRole('button', { name: 'Every thread' }).click();
    await expect
      .poll(async () => (await app.saved()).rules)
      .toEqual({
        defaults: { opened_issue: 'off' },
        repos: { 'acme/globe': { opened_issue: 'all' } },
      });
    await app.page.getByRole('button', { name: 'Use the defaults' }).click();
    await expect(issues.getByRole('button', { name: 'Off' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('a hidden thread says which rule hides it', async ({ app }) => {
    await app.open();
    await app.folders.getByRole('button', { name: 'Hidden by rules' }).click();
    await app.opener('Bump the build image').click();
    await expect(app.details).toContainText('Hidden by your rules');
  });
});

test.describe('news from GitHub', () => {
  test('a new comment appears by itself and leaves the rest alone', async ({ app }) => {
    await app.open();
    await app.opener(LABELS).click();
    await app.details.getByText('Description by').click();
    await expect(app.details.getByText('Labels collide')).toBeHidden();
    const [labels] = inbox();
    labels.events.push(
      event('comment', new Date().toISOString(), { text: 'One more thing' }),
    );
    await app.arrive({ threads: [labels] });
    await expect(app.details).toContainText('One more thing');
    await expect(app.details.getByText('Labels collide')).toBeHidden();
  });

  test('a thread that is gone closes', async ({ app }) => {
    await app.open();
    await app.opener(LABELS).click();
    await app.arrive({ removed: [ONE] });
    await expect(app.thread).toBeHidden();
    await expect(app.row(LABELS)).toHaveCount(0);
  });

  test('a problem shows above the list', async ({ app }) => {
    await app.open();
    await app.arrive({ warning: 'GitHub is not answering.' });
    await expect(app.page.locator('#notice')).toHaveText('GitHub is not answering.');
  });

  test('news does not swallow a click that is under way', async ({ app }) => {
    await app.open();
    await app.opener(LABELS).hover();
    await app.page.mouse.down();
    await app.arrive({ threads: [inbox()[2]] });
    await app.page.waitForTimeout(400);
    await app.page.mouse.up();
    await expect(app.details.getByRole('heading', { name: LABELS })).toBeVisible();
  });
});

test.describe('trouble', () => {
  test('the page foresees what the server makes of every action', async ({ app }) => {
    await app.open();
    const { threads, states } = await app.saved();
    const [thread] = threads.filter(({ id }) => id === ONE);
    let mark = states[ONE];
    /** @param {Action} action @param {string} until */
    const answerTo = (action, until) =>
      app.page.evaluate(
        async (body) => {
          const key = localStorage.getItem('github-inbox-key');
          const headers = {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          };
          const options = { method: 'POST', headers, body: JSON.stringify(body) };
          return (await fetch('/api/actions', options)).json();
        },
        { action, threads: { [ONE]: thread.version }, until },
      );
    /** @type {Action[]} */
    const actions = [
      'read',
      'unread',
      'snooze',
      'return',
      'unsubscribe',
      'subscribe',
      'done',
    ];
    for (const action of actions) {
      const until = action === 'snooze' ? '2099-01-01T08:00:00Z' : '';
      const answer = (await answerTo(action, until)).states[ONE];
      // the two clocks may differ a little
      const now = answer.returned_at;
      mark = markAfter(action, mark, thread, now, until);
      expect(mark, action).toEqual(answer);
    }
  });

  test('a change that could not be saved is taken back', async ({ app }) => {
    // the page must be waiting for news, or it would ask for everything again anyway
    const waiting = app.page.waitForRequest(/since=[1-9]/);
    await app.open();
    await waiting;
    await app.page.route('**/api/actions', (route) => route.fulfill({ status: 500 }));
    await app.row(LABELS).hover();
    await app.page.getByRole('button', { name: `Done: ${LABELS}` }).click();
    await expect(app.message).toContainText('could not be saved');
    await expect(app.row(LABELS)).toBeVisible();
  });

  test('the page says when the app has stopped', async ({ app }) => {
    await app.open();
    app.stop();
    await expect(app.page.locator('#notice')).toContainText('GitHub inbox has stopped');
  });

  test('the page says when it is not signed in', async ({ app }) => {
    await app.open();
    await app.page.evaluate(() => localStorage.clear());
    await app.page.reload();
    await expect(app.page.locator('#notice')).toContainText('isn’t signed in');
  });
});

test.describe('columns', () => {
  for (const width of [1360, 1100, 830]) {
    test(`at ${width}px, opening and closing a thread moves nothing`, async ({
      app,
    }) => {
      await app.page.setViewportSize({ width, height: 820 });
      await app.open();
      const boxes = () =>
        Promise.all(
          [app.list, app.details, app.row(LABELS), app.row(TILES)].map((part) =>
            part.boundingBox(),
          ),
        );
      const before = await boxes();
      expect(before).not.toContain(null);
      await expect(app.details).toHaveText('', { useInnerText: true });
      await app.opener(LABELS).click();
      await expect(app.thread).toBeVisible();
      expect(await boxes()).toEqual(before);
      await app.page.keyboard.press('Escape');
      await expect(app.details).toHaveText('', { useInnerText: true });
      expect(await boxes()).toEqual(before);
    });
  }

  test('the rules take the place of both the list and the details', async ({ app }) => {
    await app.open();
    const right = async () => {
      const box = await app.list.boundingBox();
      return box && box.x + box.width;
    };
    await app.folders.getByRole('button', { name: 'Rules', exact: true }).click();
    await expect(app.details).toBeHidden();
    expect(await right()).toBe(1360);
    await app.folders.getByRole('button', { name: 'Inbox' }).click();
    await expect(app.details).toBeVisible();
    expect(await right()).toBeLessThan(800);
  });

  test('both dividers drag, and stay where they were put', async ({ app }) => {
    await app.open();
    const sidebar = app.page.getByRole('separator', { name: 'Sidebar width' });
    const details = app.page.getByRole('separator', { name: 'Details width' });
    /** @param {typeof sidebar} divider @param {number} by */
    const drag = async (divider, by) => {
      const box = await divider.boundingBox();
      if (!box) throw new Error('the divider is not on the page');
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await app.page.mouse.move(x, y);
      await app.page.mouse.down();
      await app.page.mouse.move(x + by, y, { steps: 4 });
      await app.page.mouse.up();
    };
    const width = async () => (await app.folders.boundingBox())?.width ?? 0;
    const paneWidth = async () => (await app.details.boundingBox())?.width ?? 0;
    const [before, paneBefore] = [await width(), await paneWidth()];
    await drag(details, 100);
    expect(await paneWidth()).toBeLessThan(paneBefore - 60);
    await drag(sidebar, 60);
    expect(await width()).toBeGreaterThan(before + 40);
    const after = await width();
    await expect.poll(async () => (await app.saved()).layout.sidebar).toBeTruthy();
    await app.page.reload();
    await expect.poll(width).toBeCloseTo(after, 0);
    await sidebar.dblclick();
    await expect.poll(width).toBe(before);
  });

  test('the sections stay on one line, however narrow the list', async ({ app }) => {
    const samples = inbox();
    const threads = samples.flatMap((sample) =>
      Array.from({ length: 12 }, (_, i) => ({ ...sample, id: `${sample.id}${i}` })),
    );
    await app.open({ threads });
    const sections = app.list.getByRole('group', { name: 'Inbox sections' });
    await expect(sections).toContainText('60 unread');
    const height = async () => (await sections.boundingBox())?.height ?? 0;
    const oneLine = await height();
    await app.list.locator('.body').first().click();
    for (const width of [1360, 1100, 830]) {
      await app.page.setViewportSize({ width, height: 820 });
      // a redraw replaces the sections, and one that was just replaced has no size
      await expect.poll(height, `at ${width}px`).toBeCloseTo(oneLine, 0);
      await expect
        .poll(() => sections.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBe(0);
      for (const section of await sections.getByRole('button').all())
        await expect(section).toBeInViewport({ ratio: 1 });
    }
  });

  test('no row hides under the bar above the list', async ({ app }) => {
    await app.page.setViewportSize({ width: 900, height: 420 });
    await app.open();
    await app.list
      .getByRole('group', { name: 'Inbox sections' })
      .getByRole('button', { name: 'All' })
      .click();
    await app.opener(LABELS).click();
    for (let i = 0; i < 6; i++) await app.page.keyboard.press('j');
    for (let i = 0; i < 6; i++) await app.page.keyboard.press('k');
    const top = await app.page.locator('#top').boundingBox();
    const row = await app.page.locator('.row.sel').boundingBox();
    expect(row?.y).toBeGreaterThanOrEqual((top?.y ?? 0) + (top?.height ?? Infinity));
  });

  test('dividers move with the arrow keys', async ({ app }) => {
    await app.open();
    const sidebar = app.page.getByRole('separator', { name: 'Sidebar width' });
    await sidebar.focus();
    await app.page.keyboard.press('ArrowRight');
    await expect(sidebar).toHaveAttribute('aria-valuenow', '248');
  });
});
