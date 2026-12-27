// Taking in what the server says, and finding threads.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  allThreads,
  listed,
  matching,
  state,
  takeIn,
} from '../../src/github_inbox/web/js/state.js';
import { inbox, ME, NOW } from './sample.js';

/** @import {Update} from '../../src/github_inbox/web/js/types.js' */

const ITEMS = inbox(NOW);
const [ONE, TWO] = ITEMS.map((it) => it.i);
const SENT = { marks: new Set(), rules: false };

/** @param {Partial<Update>} more @returns {Update} */
const update = (more) => ({
  v: 1,
  full: false,
  items: [],
  gone: [],
  threads: {},
  rules: { def: {}, repos: {} },
  layout: {},
  pics: {},
  meta: { me: ME, at: NOW, repos: [] },
  ...more,
});
const ids = () => listed().map((thread) => thread.item.i);

beforeEach(() => {
  Object.assign(state, {
    ready: false,
    view: 'inbox',
    tab: 'needs',
    repo: '',
    query: '',
  });
  Object.assign(state, { openId: '', marks: new Map() });
  takeIn(update({ full: true, items: ITEMS }), SENT);
});

test('the page starts at the first section with something in it', () => {
  assert.equal(state.tab, 'needs');
  state.ready = false;
  takeIn(update({ full: true, items: ITEMS.slice(2) }), SENT);
  assert.equal(state.tab, 'yours');
  state.ready = false;
  takeIn(update({ full: true, items: ITEMS.slice(4) }), SENT);
  assert.equal(state.tab, 'all');
});

test('the newest thread is on top', () => {
  assert.deepEqual(ids(), [ONE, TWO]);
});

test('an update changes, adds and removes threads', () => {
  const renamed = { ...ITEMS[0], t: 'A new title' };
  const changed = takeIn(update({ items: [renamed], gone: [TWO] }), SENT);
  assert.deepEqual(ids(), [ONE]);
  assert.equal(listed()[0].item.t, 'A new title');
  assert.equal(changed.list, true);
});

test('only an update about the open thread draws it again', () => {
  state.openId = ONE;
  assert.equal(takeIn(update({ items: [ITEMS[1]] }), SENT).details, false);
  assert.equal(takeIn(update({ items: [ITEMS[0]] }), SENT).details, true);
  assert.deepEqual(takeIn(update({}), SENT), { list: false, details: false });
});

test('a change on its way is not undone by an older answer', () => {
  state.marks.set(ONE, { d: NOW });
  const unsent = { marks: new Set([ONE]), rules: true };
  takeIn(
    update({ threads: { [ONE]: {} }, rules: { def: { mention: 'off' }, repos: {} } }),
    unsent,
  );
  assert.deepEqual(state.marks.get(ONE), { d: NOW });
  assert.deepEqual(state.rules.def, {});
  takeIn(update({ full: true, items: ITEMS, threads: { [ONE]: {} } }), unsent);
  assert.deepEqual(state.marks.get(ONE), { d: NOW });
  takeIn(update({ full: true, items: ITEMS }), SENT);
  assert.equal(state.marks.get(ONE), undefined, 'the server never got it');
});

test('new rules judge every thread again', () => {
  takeIn(
    update({ rules: { def: { mention: 'off', comment: 'off' }, repos: {} } }),
    SENT,
  );
  assert.equal(allThreads().find((thread) => thread.item.i === ONE)?.box, 'inbox');
  assert.deepEqual(ids(), [TWO]);
  takeIn(update({}), SENT);
});

test('search finds words anywhere in a thread, in any order', () => {
  /** @param {string} query */
  const found = (query) => {
    state.query = query;
    return matching().map((thread) => thread.item.n);
  };
  assert.deepEqual(found('ZOOM labels'), [1]);
  assert.deepEqual(found('degrees'), [8], 'in a comment on code');
  assert.deepEqual(found('acme/compass#7'), [7]);
  assert.deepEqual(found('cleo-park'), [3, 4]);
  assert.deepEqual(found('zoom degrees'), []);
});
