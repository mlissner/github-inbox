// Images in comments. GitHub's image hosts are played by this file: nothing leaves.
import { event, inbox } from '../js/sample.js';
import { expect, test } from './app.js';

/**
 * @import {App} from './app.js'
 * @import {Image, Item} from '../../src/github_inbox/web/js/types.js'
 */

const LABELS = 'Map labels overlap at low zoom';
const ID = '01234567-89ab-cdef-0123-456789abcdef';
const UPLOAD = `https://github.com/user-attachments/assets/${ID}`;
const FILE = `https://private-user-images.githubusercontent.com/12/34-${ID}.png`;
const CHART = 'https://example.com/chart.png';
const COPY = 'https://camo.githubusercontent.com/1a2b/3c4d';

/** @param {string} key @returns {Image} */
const upload = (key) => ({ source: FILE, address: `${FILE}?jwt=${key}` });
const chart = { source: CHART, address: COPY };

/** @param {string} text @param {Image[]} images @param {Partial<Item>} [changes] */
function saying(text, images, changes) {
  const [thread] = inbox();
  const at = new Date().toISOString();
  thread.description = '';
  thread.events = [event('comment', at, { mentions_me: true, text, images })];
  return Object.assign(thread, changes);
}

/**
 * Answers for every host but the app's, with a drawing of 600 by 300.
 *
 * @param {App} app
 * @param {(url: string) => boolean | Promise<boolean>} [works]
 * @returns {Promise<string[]>} What was asked for, as it comes in.
 */
async function serveImages(app, works = () => true) {
  /** @type {string[]} */
  const asked = [];
  await app.page.route(/^https:/, async (route) => {
    const url = route.request().url();
    if (url.includes('avatars.')) return route.abort();
    asked.push(url);
    if (!(await works(url))) return route.fulfill({ status: 404 });
    const body =
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="teal"/></svg>';
    return route.fulfill({ contentType: 'image/svg+xml', body });
  });
  return asked;
}

/** @param {App} app @param {Item} thread */
async function read(app, thread) {
  await app.open({ threads: [thread] });
  await app.opener(LABELS).click();
  return app.details.locator('.md');
}

/** Waits until an image is really there. @param {import('@playwright/test').Locator} img */
const loaded = (img) =>
  expect
    .poll(() => img.evaluate((it) => /** @type {HTMLImageElement} */ (it).naturalWidth))
    .toBeGreaterThan(0);

/**
 * Where an element is. A redraw can replace it while the browser is being asked, and
 * there is no answer then, so this asks again.
 *
 * @param {import('@playwright/test').Locator} element
 */
async function boxOf(element) {
  let box = await element.boundingBox();
  await expect
    .poll(async () => {
      box ??= await element.boundingBox();
      return box;
    })
    .not.toBeNull();
  if (!box) throw new Error('it is not on the page');
  return box;
}

test('images load from GitHub, and from nowhere else', async ({ app }) => {
  const asked = await serveImages(app);
  const shown = await read(
    app,
    saying(
      [
        `![a chart](${CHART})`,
        `<img width="300" height="150" alt="labels" src="${UPLOAD}" onerror="alert(1)">`,
        '![unknown](https://tracker.example/a.png)',
      ].join('\n\n'),
      [chart, upload('one')],
    ),
  );
  await loaded(shown.getByRole('img', { name: 'a chart' }));
  await loaded(shown.getByRole('img', { name: 'labels' }));
  const box = await boxOf(shown.getByRole('img', { name: 'labels' }));
  expect([box.width, box.height]).toEqual([300, 150]);
  await expect(shown.getByRole('link', { name: 'Image: unknown' })).toHaveAttribute(
    'href',
    'https://tracker.example/a.png',
  );
  expect(asked.sort()).toEqual([COPY, `${FILE}?jwt=one`]);
});

test('an image is no wider than the comment', async ({ app }) => {
  await serveImages(app);
  const text = `<img width="4000" height="2000" src="${CHART}">`;
  const shown = await read(app, saying(text, [chart]));
  await loaded(shown.locator('img'));
  const img = await boxOf(shown.locator('img'));
  const comment = await boxOf(shown);
  expect(img.width).toBeLessThanOrEqual(comment.width);
  expect(img.width / img.height).toBeCloseTo(2, 1);
});

test('news does not load an image again', async ({ app }) => {
  const asked = await serveImages(app);
  const shown = await read(app, saying(`![map](${UPLOAD})`, [upload('one')]));
  await loaded(shown.locator('img'));
  const news = saying(`![map](${UPLOAD}) edited`, [upload('two')]);
  await app.arrive({ threads: [news] });
  await expect(shown).toContainText('edited');
  await loaded(shown.locator('img'));
  expect(asked).toEqual([`${FILE}?jwt=one`]);
});

test('an expired address is replaced', async ({ app }) => {
  await serveImages(app, (url) => url.endsWith('new'));
  const renewal = app.page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/refresh') && request.postDataJSON().images === true,
  );
  const shown = await read(app, saying(`![map](${UPLOAD})`, [upload('old')]));
  await expect(shown.getByRole('link', { name: 'Image: map' })).toHaveAttribute(
    'href',
    UPLOAD,
  );
  expect((await renewal).postDataJSON().id).toBe('acme/atlas#1');
  await app.arrive({ threads: [saying(`![map](${UPLOAD})`, [upload('new')])] });
  await loaded(shown.getByRole('img', { name: 'map' }));
});

test('an image that is gone is a link, and is not asked for again and again', async ({
  app,
}) => {
  const asked = await serveImages(app, () => false);
  /** @type {unknown[]} */
  const renewals = [];
  app.page.on('request', (request) => {
    if (!request.url().endsWith('/api/refresh')) return;
    if (request.postDataJSON().images) renewals.push(request);
  });
  const text = `![map](${UPLOAD}) ![a chart](${CHART})`;
  const shown = await read(app, saying(text, [upload('one'), chart]));
  await expect(shown.getByRole('link', { name: 'Image: map' })).toBeVisible();
  await expect(shown.getByRole('link', { name: 'Image: a chart' })).toBeVisible();
  await app.arrive({ threads: [saying(`${text} two`, [upload('two'), chart])] });
  await expect(shown).toContainText('two');
  await expect.poll(() => asked.length).toBe(3);
  await expect(shown.getByRole('link', { name: 'Image: map' })).toBeVisible();
  await app.arrive({ threads: [saying(`${text} three`, [upload('two'), chart])] });
  await expect(shown).toContainText('three');
  expect(asked).toHaveLength(3);
  expect(renewals).toHaveLength(1);
});

test('the text does not move when an image arrives', async ({ app }) => {
  /** @type {(value: boolean) => void} */
  let arrive = () => {};
  const later = new Promise((resolve) => {
    arrive = resolve;
  });
  await serveImages(app, () => later.then(() => true));
  const text = `<img width="400" height="200" src="${UPLOAD}">\n\nBelow it.`;
  const shown = await read(app, saying(text, [upload('one')]));
  const top = async () => (await boxOf(shown.getByText('Below it.'))).y;
  const before = await top();
  arrive(true);
  await loaded(shown.locator('img'));
  expect(await top()).toBe(before);
});

test('an image opens larger, and closes again', async ({ app }) => {
  await serveImages(app);
  const text = `<img width="200" height="100" alt="map" src="${UPLOAD}">`;
  const shown = await read(app, saying(text, [upload('one')]));
  const opener = shown.getByRole('button', { name: 'Enlarge image: map' });
  await opener.click();
  const large = app.page.getByRole('dialog', { name: 'Image' });
  const img = large.getByRole('img', { name: 'map' });
  await loaded(img);
  expect((await boxOf(img)).width).toBe(600);
  await expect(large.getByRole('link', { name: 'Open original' })).toHaveAttribute(
    'href',
    UPLOAD,
  );
  // a redraw in the meantime makes a new button
  await app.arrive({ threads: [saying(`${text} edited`, [upload('two')])] });
  await expect(shown).toContainText('edited');
  await app.page.keyboard.press('Escape');
  await expect(large).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(app.details).toBeVisible();
});

test('an image in a link follows the link', async ({ app }) => {
  await serveImages(app);
  const text = `[![build](${CHART})](https://example.com/builds)`;
  const shown = await read(app, saying(text, [chart]));
  await loaded(shown.getByRole('link', { name: 'build' }).locator('img'));
  await expect(shown.getByRole('link')).toHaveAttribute(
    'href',
    'https://example.com/builds',
  );
  await expect(shown.getByRole('button')).toHaveCount(0);
});

test('one image can be in several places', async ({ app }) => {
  const asked = await serveImages(app);
  const text = `![one](${CHART}) ![two](${CHART})`;
  const thread = saying(text, [chart], { description: text, images: [chart] });
  const shown = await read(app, thread);
  await expect(shown.locator('img')).toHaveCount(4);
  for (const img of await shown.locator('img').all()) await loaded(img);
  expect(new Set(asked)).toEqual(new Set([COPY]));
});

test('of a pair for dark and light pages, only the dark one shows', async ({ app }) => {
  await serveImages(app);
  const light = `${CHART}#gh-light-mode-only`;
  const text = `![dark](${CHART}#gh-dark-mode-only) ![light](${light})`;
  const shown = await read(app, saying(text, [chart]));
  await expect(shown.getByRole('img')).toHaveCount(1);
  await expect(shown.getByRole('img', { name: 'dark' })).toBeVisible();
});

test('a video is a link', async ({ app }) => {
  const asked = await serveImages(app);
  const text = [
    `<video src="${UPLOAD}" controls></video>`,
    `<video><source src="${CHART}"></video>`,
  ].join('\n\n');
  const shown = await read(app, saying(text, []));
  const links = shown.getByRole('link', { name: 'View video' });
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute('href', UPLOAD);
  expect(asked).toEqual([]);
});

test('Back and loading again return to the same spot below an image', async ({
  app,
}) => {
  const asked = await serveImages(app);
  const lines = Array.from({ length: 60 }, (_, i) => `Line ${i}.`).join('\n\n');
  const thread = saying(`![map](${UPLOAD})\n\n${lines}`, [upload('one')]);
  const other = inbox()[1];
  await app.open({ threads: [thread, other] });
  await app.opener(LABELS).click();
  await loaded(app.details.locator('.md img'));
  const pane = app.page.locator('#thread');
  await pane.evaluate((element) => {
    element.scrollTop = 700;
  });
  await app.opener(other.title).click();
  await expect(app.details.getByRole('heading', { name: other.title })).toBeVisible();
  await app.page.goBack();
  await expect(app.details.getByRole('heading', { name: LABELS })).toBeVisible();
  const top = () => pane.evaluate((element) => element.scrollTop);
  await expect.poll(top).toBe(700);
  expect(asked).toHaveLength(1);
  const line = app.details.getByText('Line 20.');
  const place = (await boxOf(line)).y;
  await app.page.reload();
  await loaded(app.details.locator('.md img'));
  await expect.poll(async () => (await boxOf(line)).y).toBe(place);
});
