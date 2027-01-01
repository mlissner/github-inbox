// How the page signs in and sends its key.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

const KEY = 'github-inbox-key';
const API = '../../src/github_inbox/web/js/api.js';
let copies = 0;

/**
 * Loads the module as a newly opened page does, with a stand-in browser around it.
 *
 * @param {string} hash
 * @param {{stored?: string, answers?: Record<string, [number, object]>}} [options]
 */
async function open(hash, { stored, answers = {} } = {}) {
  /** @type {[url: string, options: RequestInit][]} */
  const asked = [];
  /** @type {string[]} */
  const shown = [];
  const kept = new Map(stored ? [[KEY, stored]] : []);
  Object.assign(globalThis, {
    location: { hash, pathname: '/' },
    history: { replaceState: (/** @type {any[]} */ ...args) => shown.push(args[2]) },
    fetch: async (/** @type {string} */ url, /** @type {RequestInit} */ options) => {
      asked.push([url, options]);
      const [status, body] = answers[url] ?? [200, {}];
      return Response.json(body, { status });
    },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (/** @type {string} */ name) => kept.get(name) ?? null,
      setItem: (/** @type {string} */ name, /** @type {string} */ value) =>
        kept.set(name, value),
    },
  });
  /** @type {typeof import('../../src/github_inbox/web/js/api.js')} */
  const api = await import(`${API}?copy=${copies++}`);
  const headers = () => new Headers(asked.at(-1)?.[1].headers);
  return { ...api, asked, shown, kept, headers };
}

const { fetch } = globalThis;
afterEach(() => {
  globalThis.fetch = fetch;
  mock.timers.reset();
});

test('a ticket is traded for a key before anything else, and leaves the address', async () => {
  const page = await open('#ticket=t1', {
    stored: 'old',
    answers: { '/api/session': [200, { key: 'new' }] },
  });
  await Promise.all([page.post('sync'), page.post('refresh', { id: 'a' })]);
  assert.deepEqual(
    page.asked.map(([url]) => url),
    ['/api/session', '/api/sync', '/api/refresh'],
  );
  assert.equal(page.asked[0][1].body, '{"ticket":"t1"}');
  assert.equal(page.headers().get('Authorization'), 'Bearer new');
  assert.deepEqual(page.shown, ['/']);
});

test('a used ticket does not sign the page out', async () => {
  const page = await open('#ticket=used', {
    stored: 'old',
    answers: { '/api/session': [403, {}] },
  });
  await page.post('sync');
  assert.equal(page.headers().get('Authorization'), 'Bearer old');
  assert.equal(page.headers().get('Content-Type'), 'application/json');
});

test('an old tab picks up the key of a new one', async () => {
  const page = await open('', { stored: 'old' });
  await page.post('sync');
  page.kept.set(KEY, 'new');
  await page.post('sync');
  assert.equal(page.headers().get('Authorization'), 'Bearer new');
});

test('errors say whether the page is signed out', async () => {
  const page = await open('', {
    answers: { '/api/sync': [403, {}], '/api/refresh': [500, {}] },
  });
  await assert.rejects(page.post('sync'), { signedOut: true });
  await assert.rejects(page.post('refresh'), { signedOut: false });
});

test('errors say what the app said', async () => {
  const error = 'GitHub refused: it is locked';
  const page = await open('', {
    answers: { '/api/react': [502, { error }], '/api/sync': [500, {}] },
  });
  await assert.rejects(page.react('a', 'b', 'HEART', true), { message: error });
  await assert.rejects(page.post('sync'), { message: 'The app answered 500' });
});

test('a request waits for an app that is restarting', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  /** @type {Record<string, [number, object]>} */
  const answers = { '/api/sync': [503, {}] };
  const page = await open('', { answers });
  let answered = false;
  const answer = page.post('sync').then((result) => {
    answered = true;
    return result;
  });
  const settle = () => new Promise((done) => setImmediate(done));
  await settle();
  mock.timers.tick(250);
  await settle();
  assert.equal(page.asked.length, 2);
  assert.equal(answered, false);
  answers['/api/sync'] = [200, { ok: true }];
  mock.timers.tick(250);
  assert.deepEqual(await answer, { ok: true });
});

test('a request does not wait for ever', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const page = await open('', { answers: { '/api/sync': [503, {}] } });
  const refused = assert.rejects(page.post('sync'), { signedOut: false });
  await new Promise((done) => setImmediate(done));
  mock.timers.tick(31e3);
  await refused;
});
