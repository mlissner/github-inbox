// Taking in what the server says, and finding threads.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { UNMARKED } from '../../src/github_inbox/web/js/marks.js';
import {
  allThreads,
  hiddenByFilter,
  listed,
  matching,
  needingYou,
  state,
  takeIn,
} from '../../src/github_inbox/web/js/state.js';
import { inbox, ME, mark, NOW } from './sample.js';

/** @import {Update} from '../../src/github_inbox/web/js/types.js' */

const ITEMS = inbox(NOW);
const [ONE, TWO] = ITEMS.map((it) => it.id);
const MINE = mark({ done_until: NOW });
const SENT = { marks: new Set(), rules: false, reply: () => false };

/** @param {Partial<Update>} more @returns {Update} */
const update = (more) => ({
  version: 1,
  full: false,
  threads: [],
  removed: [],
  states: {},
  replies: {},
  rules: { defaults: {}, repos: {} },
  layout: {},
  avatars: {},
  build: '',
  status: {
    login: ME,
    synced_at: NOW,
    syncing: false,
    loading: 0,
    warning: '',
    notice: '',
    repos: [],
  },
  ...more,
});
const ids = () => listed().map((thread) => thread.item.id);

beforeEach(() => {
  Object.assign(state, {
    ready: false,
    view: 'inbox',
    tab: 'needs',
    kind: '',
    repo: '',
    query: '',
  });
  Object.assign(state, { openId: '', marks: new Map() });
  takeIn(update({ full: true, threads: ITEMS }), SENT);
});

test('the page starts at the first section with something in it', () => {
  assert.equal(state.tab, 'needs');
  state.ready = false;
  takeIn(update({ full: true, threads: ITEMS.slice(2) }), SENT);
  assert.equal(state.tab, 'yours');
  state.ready = false;
  takeIn(update({ full: true, threads: ITEMS.slice(4) }), SENT);
  assert.equal(state.tab, 'all');
});

test('the newest thread is on top', () => {
  assert.deepEqual(ids(), [ONE, TWO]);
});

test('an update changes, adds and removes threads', () => {
  const renamed = { ...ITEMS[0], title: 'A new title' };
  const changed = takeIn(update({ threads: [renamed], removed: [TWO] }), SENT);
  assert.deepEqual(ids(), [ONE]);
  assert.equal(listed()[0].item.title, 'A new title');
  assert.equal(changed.list, true);
});

test('only an update about the open thread draws it again', () => {
  state.openId = ONE;
  assert.equal(takeIn(update({ threads: [ITEMS[1]] }), SENT).details, false);
  assert.equal(takeIn(update({ threads: [ITEMS[0]] }), SENT).details, true);
  assert.deepEqual(takeIn(update({}), SENT), { list: false, details: false });
});

test('a change on its way is not undone by an older answer', () => {
  state.marks.set(ONE, MINE);
  const unsent = { ...SENT, marks: new Set([ONE]), rules: true };
  takeIn(
    update({
      states: { [ONE]: UNMARKED },
      rules: { defaults: { mention: 'off' }, repos: {} },
    }),
    unsent,
  );
  assert.deepEqual(state.marks.get(ONE), MINE);
  assert.deepEqual(state.rules.defaults, {});
  takeIn(update({ full: true, threads: ITEMS, states: { [ONE]: UNMARKED } }), unsent);
  assert.deepEqual(state.marks.get(ONE), MINE);
  takeIn(update({ full: true, threads: ITEMS }), SENT);
  assert.equal(state.marks.get(ONE), undefined, 'the server never got it');
});

test('new rules judge every thread again', () => {
  takeIn(
    update({ rules: { defaults: { mention: 'off', comment: 'off' }, repos: {} } }),
    SENT,
  );
  assert.equal(allThreads().find((thread) => thread.item.id === ONE)?.box, 'inbox');
  assert.deepEqual(ids(), [TWO]);
  takeIn(update({}), SENT);
});

test('search finds words anywhere in a thread, in any order', () => {
  /** @param {string} query */
  const found = (query) => {
    state.query = query;
    return matching().map((thread) => thread.item.number);
  };
  assert.deepEqual(found('ZOOM labels'), [1]);
  assert.deepEqual(found('degrees'), [8], 'in a comment on code');
  assert.deepEqual(found('acme/compass#7'), [7]);
  assert.deepEqual(found('cleo-park'), [3, 4]);
  assert.deepEqual(found('zoom degrees'), []);
});

test('the filter shows one kind, and every thread has a kind', () => {
  const kinds = /** @type {const} */ (['issue', 'pull', 'run', 'release', 'other']);
  const threads = kinds.map((kind, i) => ({
    ...ITEMS[1],
    id: `acme/atlas#${i}`,
    kind,
  }));
  takeIn(update({ full: true, threads }), SENT);
  state.tab = 'all';
  /** @param {import('../../src/github_inbox/web/js/types.js').Kind} kind */
  const found = (kind) => {
    state.kind = kind;
    return [listed().length, hiddenByFilter()];
  };
  assert.deepEqual(found(''), [5, 0]);
  assert.deepEqual(found('pull'), [1, 4]);
  assert.deepEqual(found('issue'), [1, 4]);
  assert.deepEqual(found('other'), [3, 2]);
});

test('the page starts at a section with something that the filter shows', () => {
  state.kind = 'pull';
  state.ready = false;
  takeIn(update({ full: true, threads: [ITEMS[0], ITEMS[3]] }), SENT);
  assert.equal(state.tab, 'yours');
});

test('a thread shows what your reply does until it comes back', () => {
  /** @param {Partial<import('../../src/github_inbox/web/js/types.js').Reply>} more */
  const reply = (more) =>
    update({
      replies: {
        [ONE]: {
          text: '',
          next: '',
          move: 'completed',
          stage: 'waiting',
          problem: '',
          ...more,
        },
      },
    });
  state.openId = ONE;
  assert.deepEqual(takeIn(reply({}), SENT), { list: true, details: true });
  assert.deepEqual(ids(), [TWO]);
  assert.equal(state.items.get(ONE)?.state, 'open', 'what GitHub said is kept');
  takeIn(reply({ move: '', stage: 'draft', problem: 'Refused' }), SENT);
  assert.deepEqual(ids(), [ONE, TWO], 'in its old place');
  assert.equal(state.sent.size, 0);
  // a comment that this page sent less than a second ago
  state.sent.set(ONE, { at: NOW, shown: false });
  takeIn(reply({ text: 'Hello', move: '' }), SENT);
  assert.deepEqual(ids(), [ONE, TWO]);
  takeIn(update({}), SENT);
});

test('a reply that is newer here stays', () => {
  /** @param {string} text @returns {import('../../src/github_inbox/web/js/types.js').Reply} */
  const reply = (text) => ({ text, next: '', move: '', stage: 'draft', problem: '' });
  const theirs = { [ONE]: reply('old'), [TWO]: reply('from another tab') };
  state.replies.set(ONE, reply('old, and more'));
  const unsent = { ...SENT, reply: (/** @type {string} */ id) => id === ONE };
  assert.equal(takeIn(update({ replies: theirs }), unsent).list, true);
  assert.equal(state.replies.get(ONE)?.text, 'old, and more');
  assert.equal(state.replies.get(TWO)?.text, 'from another tab');
  assert.equal(takeIn(update({ replies: theirs }), unsent).list, false);
  takeIn(update({}), SENT);
  assert.equal(state.replies.size, 0, 'sent or deleted');
});

test('what needs you is counted while unread, whatever the list shows', () => {
  assert.equal(needingYou(), 2);
  Object.assign(state, {
    view: 'done',
    repo: 'acme/compass',
    query: 'x',
    kind: 'pull',
  });
  assert.equal(needingYou(), 2);
  takeIn(update({ states: { [ONE]: MINE } }), SENT);
  assert.equal(needingYou(), 1);
  takeIn(update({ states: { [TWO]: mark({ read_until: NOW }) } }), SENT);
  assert.equal(needingYou(), 0);
});
