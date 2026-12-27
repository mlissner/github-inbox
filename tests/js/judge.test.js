// Which box a thread lands in, whether it is unread, and when it comes back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../../src/github_inbox/web/js/judge.js';
import { markAfter, UNMARKED } from '../../src/github_inbox/web/js/marks.js';
import { before, event, item, ME, mark, NOW, pull, rules } from './sample.js';

/** @import {Item, Mark, Rules} from '../../src/github_inbox/web/js/types.js' */

const T1 = before({ days: 5 });
const T2 = before({ days: 3 });
const T3 = before({ days: 1 });
const LATER = '2026-03-12T08:00:00Z';

/** @param {Partial<Item>} it @param {Partial<Mark>} [did] @param {Rules} [set] @param {string} [now] */
const judged = (it, did, set = rules(), now = NOW) =>
  judge(item(it), mark(did), set, ME, now);

/** A thread that you take part in, with one comment. */
const joined = { relations: ['commented'], events: [event('comment', T1)] };
/** The same thread after something else happened. @param {object} more */
const joinedAnd = (more) => ({
  ...joined,
  events: [...joined.events, event('comment', T3, more)],
});

test('comments reach the inbox only where you are involved', () => {
  assert.equal(judged({ events: [event('comment', T1)] }).box, 'filtered');
  assert.equal(judged(joined).box, 'inbox');
  assert.equal(judged(joined).tab, 'yours');
});

test('a new thread in a repository you follow is under Watching', () => {
  const thread = judged({ events: [event('opened_issue', T1)] });
  assert.deepEqual([thread.box, thread.tab], ['inbox', 'watching']);
});

test('what you did yourself is not news', () => {
  assert.equal(
    judged({ ...joined, events: [event('comment', T1, { actor: ME })] }).box,
    'filtered',
  );
});

test('acting last, on GitHub or here, makes a thread done until something happens', () => {
  assert.equal(judged({ ...joined, my_last_action_at: T2 }).box, 'done');
  assert.equal(judged(joined, { done_until: T2 }).box, 'done');
  assert.equal(judged(joinedAnd({}), { done_until: T2 }).box, 'inbox');
});

test('mentions and assignments need you', () => {
  assert.equal(
    judged({ events: [event('comment', T1, { mentions_me: true })] }).tab,
    'needs',
  );
  assert.equal(
    judged({ events: [event('assigned', T1)], relations: ['assignee'] }).tab,
    'needs',
  );
});

test('a verdict needs you on your own open pull request only', () => {
  /** @type {Partial<Item>} */
  const mine = {
    kind: 'pull',
    author: ME,
    relations: ['author'],
    events: [event('approved', T1)],
  };
  assert.equal(judged(mine).tab, 'needs');
  assert.equal(judged({ ...mine, state: 'merged' }).tab, 'yours');
});

test('a failed run needs you', () => {
  /** @type {Partial<Item>} */
  const run = {
    kind: 'run',
    state: 'failed',
    relations: ['author'],
    events: [event('run_failed', T1)],
  };
  assert.equal(judged(run).tab, 'needs');
});

test('a review you owe stays in the inbox although you commented since', () => {
  /** @type {Partial<Item>} */
  const asked = {
    kind: 'pull',
    relations: ['reviewer'],
    events: [event('review_requested', T1)],
    pull: pull({ review_requested: true }),
    my_last_action_at: T2,
  };
  assert.equal(judged(asked).tab, 'needs');
  assert.equal(judged(asked).waiting, true);
  assert.equal(
    judged({ ...asked, pull: pull() }).box,
    'done',
    'someone withdrew the request',
  );
  assert.equal(judged(asked, { done_until: T2 }).box, 'done', 'you marked it done');
  const off = rules({ defaults: { review_requested: 'off' } });
  assert.equal(judged(asked, undefined, off).box, 'filtered');
});

test('a snoozed thread returns, unread, at its time', () => {
  const did = { snoozed_until: LATER, snoozed_at: T2, read_until: T2 };
  assert.equal(judged(joined, did).box, 'snoozed');
  const back = judged(joined, did, rules(), '2026-03-12T08:00:01Z');
  assert.deepEqual(
    [back.box, back.back, back.early, back.unread],
    ['inbox', true, false, true],
  );
  assert.equal(back.at, LATER, 'it sorts by when it came back');
  // the server takes note of it, and then you read it
  const read = judged(joined, { returned_at: T3, read_until: T3 });
  assert.deepEqual([read.box, read.unread, read.back], ['inbox', false, true]);
});

test('only something aimed at you ends a snooze early', () => {
  const did = { snoozed_until: LATER, snoozed_at: T2, read_until: T2 };
  assert.equal(judged(joinedAnd({}), did).box, 'snoozed');
  const early = judged(joinedAnd({ mentions_me: true }), did);
  assert.deepEqual([early.box, early.early, early.back], ['inbox', true, false]);
});

test('a thread with nothing to show still returns from its snooze', () => {
  const quiet = { events: [event('labeled', T1)] };
  const back = judged(quiet, { snoozed_until: T3, snoozed_at: T2 });
  assert.equal(back.box, 'inbox');
  assert.equal(back.shown.length, 1);
});

test('an unsubscribed thread is quiet until something is aimed at you', () => {
  assert.equal(judged(joinedAnd({}), { unsubscribed_at: T2 }).box, 'unsub');
  assert.equal(
    judged(joinedAnd({ mentions_me: true }), { unsubscribed_at: T2 }).box,
    'inbox',
  );
});

test('a thread is unread when something came after you read it', () => {
  assert.equal(judged(joined).unread, true);
  assert.equal(judged(joined, { read_until: T2 }).unread, false);
  assert.equal(judged(joinedAnd({}), { read_until: T2 }).unread, true);
  assert.equal(
    judged(joined, { read_until: T2, keep_unread: true }).unread,
    true,
    'you marked it unread',
  );
  assert.equal(
    judged({ ...joined, my_last_action_at: T2 }).unread,
    false,
    'only the inbox has unread threads',
  );
});

test('events kept for context are not a reason', () => {
  assert.equal(
    judged({ ...joined, events: [event('comment', T1, { context: true })] }).box,
    'filtered',
  );
});

test('every action puts the thread where its name says', () => {
  /** @param {import('../../src/github_inbox/web/js/marks.js').Action} action @param {Partial<Mark>} [did] */
  const after = (action, did) =>
    judged(joined, markAfter(action, mark(did), item(joined), NOW, LATER));
  assert.equal(after('done').box, 'done');
  assert.equal(after('snooze').box, 'snoozed');
  assert.equal(after('unsubscribe').box, 'unsub');
  assert.equal(after('read').unread, false);
  assert.equal(after('unread', { read_until: T2 }).unread, true);
  assert.equal(after('subscribe', { unsubscribed_at: T2 }).box, 'inbox');
  const snoozed = { snoozed_until: LATER, snoozed_at: T2, read_until: T2 };
  assert.equal(after('done', snoozed).box, 'done', 'also from a snooze');
  assert.equal(after('done', { returned_at: T3 }).box, 'done', 'also when back');
  assert.equal(after('snooze', { unsubscribed_at: T2 }).box, 'snoozed');
  for (const did of [snoozed, { done_until: T2, read_until: T2 }]) {
    const back = after('return', did);
    assert.deepEqual([back.box, back.unread, back.back], ['inbox', true, true]);
  }
});

test('an action covers what was on screen, and nothing newer', () => {
  const seen = item({ ...joined, version: T2 });
  const done = markAfter('done', UNMARKED, seen, NOW);
  assert.deepEqual([done.done_until, done.read_until], [T2, T2]);
  assert.equal(judged(joinedAnd({}), done).box, 'inbox');
  const late = item({ ...joinedAnd({}), version: T2 });
  assert.equal(markAfter('done', UNMARKED, late, NOW).done_until, T3);
});

test('a thread with only its title still says why it is here', () => {
  const bare = {
    state: '',
    author: '',
    created_at: '',
    relations: ['mentioned'],
    events: [event('mention', T1, { actor: 'Someone' })],
  };
  assert.equal(judged(bare).tab, 'needs');
  assert.equal(judged(bare).lead.text, 'mentioned you');
});
