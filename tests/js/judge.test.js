// Which box a thread lands in, whether it is unread, and when it comes back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../../src/github_inbox/web/js/judge.js';
import { changeFor } from '../../src/github_inbox/web/js/marks.js';
import { before, event, item, ME, NOW } from './sample.js';

/** @import {Item, Mark, Rules} from '../../src/github_inbox/web/js/types.js' */

const RULES = { def: {}, repos: {} };
const T1 = before({ days: 5 });
const T2 = before({ days: 3 });
const T3 = before({ days: 1 });
const LATER = '2026-03-12T08:00:00Z';

/** @param {Partial<Item>} it @param {Mark} [mark] @param {Rules} [rules] @param {string} [now] */
const judged = (it, mark, rules = RULES, now = NOW) =>
  judge(item(it), mark, rules, ME, now);

/** A thread that you take part in, with one comment. */
const joined = { rel: ['commented'], ev: [event('comment', T1)] };
/** The same thread after something else happened. @param {object} more */
const joinedAnd = (more) => ({
  ...joined,
  ev: [...joined.ev, event('comment', T3, more)],
});

test('comments reach the inbox only where you are involved', () => {
  assert.equal(judged({ ev: [event('comment', T1)] }).box, 'filtered');
  assert.equal(judged(joined).box, 'inbox');
  assert.equal(judged(joined).tab, 'yours');
});

test('a new thread in a repository you follow is under Watching', () => {
  const thread = judged({ ev: [event('opened_issue', T1)] });
  assert.deepEqual([thread.box, thread.tab], ['inbox', 'watching']);
});

test('what you did yourself is not news', () => {
  assert.equal(
    judged({ ...joined, ev: [event('comment', T1, { w: ME })] }).box,
    'filtered',
  );
});

test('acting last, on GitHub or here, makes a thread done until something happens', () => {
  assert.equal(judged({ ...joined, lm: T2 }).box, 'done');
  assert.equal(judged(joined, { d: T2 }).box, 'done');
  assert.equal(judged(joinedAnd({}), { d: T2 }).box, 'inbox');
});

test('mentions and assignments need you', () => {
  assert.equal(judged({ ev: [event('comment', T1, { m: 1 })] }).tab, 'needs');
  assert.equal(judged({ ev: [event('assigned', T1)], rel: ['assignee'] }).tab, 'needs');
});

test('a verdict needs you on your own open pull request only', () => {
  const pull = { k: 'pr', a: ME, rel: ['author'], ev: [event('approved', T1)] };
  assert.equal(judged(pull).tab, 'needs');
  assert.equal(judged({ ...pull, st: 'merged' }).tab, 'yours');
});

test('a failed run needs you', () => {
  const run = { k: 'ci', st: 'failed', rel: ['author'], ev: [event('ci_failed', T1)] };
  assert.equal(judged(run).tab, 'needs');
});

test('a review you owe stays in the inbox although you commented since', () => {
  const pull = {
    k: 'pr',
    rel: ['reviewer'],
    ev: [event('review_requested', T1)],
    lm: T2,
  };
  assert.equal(judged({ ...pull, pend: 1 }).tab, 'needs');
  assert.equal(judged({ ...pull, pend: 1 }).waiting, true);
  assert.equal(
    judged({ ...pull, pend: 0 }).box,
    'done',
    'someone withdrew the request',
  );
  assert.equal(
    judged({ ...pull, pend: 1 }, { d: T2 }).box,
    'done',
    'you marked it done',
  );
  const off = { def: { review_requested: 'off' }, repos: {} };
  assert.equal(judged({ ...pull, pend: 1 }, undefined, off).box, 'filtered');
});

test('a snoozed thread returns, unread, at its time', () => {
  const mark = { s: LATER, sa: T2, r: T2 };
  assert.equal(judged(joined, mark).box, 'snoozed');
  const back = judged(joined, mark, RULES, '2026-03-12T08:00:01Z');
  assert.deepEqual(
    [back.box, back.woke, back.early, back.unread],
    ['inbox', true, false, true],
  );
  assert.equal(back.at, LATER, 'it sorts by when it came back');
  const read = judged(
    joined,
    { ...mark, r: '2026-03-12T09:00:00Z' },
    RULES,
    '2026-03-12T10:00:00Z',
  );
  assert.deepEqual([read.box, read.unread], ['inbox', false]);
});

test('only something aimed at you ends a snooze early', () => {
  const mark = { s: LATER, sa: T2, r: T2 };
  assert.equal(judged(joinedAnd({}), mark).box, 'snoozed');
  const early = judged(joinedAnd({ m: 1 }), mark);
  assert.deepEqual([early.box, early.early, early.woke], ['inbox', true, false]);
});

test('a thread with nothing to show still returns from its snooze', () => {
  const quiet = { ev: [event('labeled', T1)] };
  const back = judged(quiet, { s: T3, sa: T2 });
  assert.equal(back.box, 'inbox');
  assert.equal(back.shown.length, 1);
});

test('done after a snooze stays done', () => {
  assert.equal(judged(joined, { s: T3, sa: T2, d: T3 }).box, 'done');
});

test('an unsubscribed thread is quiet until something is aimed at you', () => {
  assert.equal(judged(joinedAnd({}), { x: T2 }).box, 'unsub');
  assert.equal(judged(joinedAnd({ m: 1 }), { x: T2 }).box, 'inbox');
});

test('a thread is unread when something came after you read it', () => {
  assert.equal(judged(joined).unread, true);
  assert.equal(judged(joined, { r: T2 }).unread, false);
  assert.equal(judged(joinedAnd({}), { r: T2 }).unread, true);
  assert.equal(judged(joined, { r: T2, n: 1 }).unread, true, 'you marked it unread');
  assert.equal(
    judged({ ...joined, lm: T2 }).unread,
    false,
    'only the inbox has unread threads',
  );
});

test('events kept for context are not a reason', () => {
  assert.equal(
    judged({ ...joined, ev: [event('comment', T1, { old: 1 })] }).box,
    'filtered',
  );
});

test('every action puts the thread where its name says', () => {
  /** @param {Parameters<typeof changeFor>[0]} action @param {Mark} [mark] */
  const after = (action, mark = {}) =>
    judged(joined, { ...mark, ...changeFor(action, mark, NOW, LATER) });
  assert.equal(after('done').box, 'done');
  assert.equal(after('snooze').box, 'snoozed');
  assert.equal(after('unsub').box, 'unsub');
  assert.equal(after('read').unread, false);
  assert.equal(after('unread', { r: T2 }).unread, true);
  assert.equal(after('resub', { x: T2 }).box, 'inbox');
  assert.equal(after('back', { d: T2, r: T2 }).box, 'inbox');
  assert.equal(after('done', { s: LATER, sa: T2 }).box, 'done', 'also from a snooze');
  assert.equal(after('snooze', { x: T2 }).box, 'snoozed', 'also when unsubscribed');
  const woken = after('wake', { s: LATER, sa: T2, r: T2 });
  assert.deepEqual([woken.box, woken.unread], ['inbox', true]);
});
