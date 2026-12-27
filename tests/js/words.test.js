// The sentences on the page: who did what, in words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../../src/github_inbox/web/js/judge.js';
import {
  alsoHappened,
  count,
  deed,
  leadOf,
  plain,
} from '../../src/github_inbox/web/js/words.js';
import { before, event, item, ME, NOW } from './sample.js';

/** @import {Item, ThreadEvent} from '../../src/github_inbox/web/js/types.js' */

const T1 = before({ days: 3 });
const T2 = before({ days: 2 });
const T3 = before({ days: 1 });

/** @param {ThreadEvent[]} events @param {Partial<Item>} [more] */
const lead = (events, more) =>
  leadOf(
    item(more),
    events.map((e) => ({ event: e, kind: e.m ? 'mention' : e.k })),
    ME,
  );
/** @param {Partial<Item>} more */
const also = (more) => {
  const rules = { def: { commits: 'all' }, repos: {} };
  return alsoHappened(judge(item({ rel: ['author'], ...more }), {}, rules, ME, NOW));
};

test('a mention explains a thread better than a newer comment', () => {
  const best = lead([
    event('comment', T1, { w: 'ben-okafor', m: 1, x: `@${ME} look` }),
    event('comment', T3),
  ]);
  assert.deepEqual([best.who, best.text], ['ben-okafor', 'mentioned you']);
});

test('of equals, the newest leads', () => {
  const best = lead([
    event('comment', T1, { x: 'old' }),
    event('comment', T3, { x: 'new' }),
  ]);
  assert.equal(best.quote, 'new');
});

test('a sentence says whose thread it is', () => {
  /** @param {Partial<Item>} more */
  const text = (more) => deed(item(more), event('comment', T1), 'comment', ME);
  assert.equal(text({}), 'commented on this issue');
  assert.equal(text({ a: ME, k: 'pr' }), 'commented on your pull request');
  assert.equal(text({ as: [ME] }), 'commented on the issue assigned to you');
});

test('a sentence spells out how much', () => {
  const pull = item({ k: 'pr' });
  /** @param {string} k @param {object} more */
  const text = (k, more) => deed(pull, event(k, T1, more), k, ME);
  assert.equal(
    text('review_comment', { iln: 1 }),
    'left 1 code comment on this pull request',
  );
  assert.equal(
    text('review_comment', { iln: 3 }),
    'left 3 code comments on this pull request',
  );
  assert.equal(text('commits', {}), 'pushed a commit');
  assert.equal(text('commits', { n: 4 }), 'pushed 4 commits');
  assert.equal(text('something_new', {}), 'updated this');
});

test('the rest is told in words, with names', () => {
  const lines = also({
    k: 'pr',
    ev: [
      event('comment', T1, { w: 'cleo-park' }),
      event('comment', T1, { w: 'dan-wu' }),
      event('comment', T2, { w: 'eve-ito' }),
      event('commits', T2, { n: 2 }),
      event('comment', T3, { m: 1 }),
      event('merged', T3, { w: 'ben-okafor' }),
    ],
  });
  assert.deepEqual(lines, [
    '3 more comments from cleo-park, dan-wu and 1 other',
    '2 new commits',
    'merged by ben-okafor',
  ]);
});

test('a review you owe is mentioned when something else leads', () => {
  const pull = { k: 'pr', pend: 1, rel: ['reviewer'] };
  const request = event('review_requested', T1, { w: 'ben-okafor' });
  assert.deepEqual(also({ ...pull, ev: [request, event('comment', T2, { m: 1 })] }), [
    'ben-okafor asked for your review',
  ]);
  assert.deepEqual(also({ ...pull, ev: [request] }), []);
});

test('count makes plurals', () => {
  assert.equal(count(1, 'thread'), '1 thread');
  assert.equal(count(0, 'thread'), '0 threads');
  assert.equal(count(2, 'reply', 'replies'), '2 replies');
});

test('a quote is plain text', () => {
  const cases = {
    '## Title\nSome **bold** and `code`': 'Title Some bold and code',
    '> quoted\n\nMy answer': 'My answer',
    'See [the docs](https://example.com/a) now': 'See the docs now',
    '![a chart](https://example.com/a.png) as shown': '(image) as shown',
    '[![build](https://example.com/b.svg)](https://example.com) ok': '(image) ok',
    'Before\n```js\nlet a = 1;\n```\nafter': 'Before [code] after',
    '<details><summary>Log</summary>text</details>': 'Log text',
    '| a | b |\n|---|---|\n| 1 | 2 |': 'a b 1 2',
    'snake_case stays, _this_ does not': 'snake_case stays, this does not',
  };
  for (const [markdown, text] of Object.entries(cases))
    assert.equal(plain(markdown), text);
  assert.equal(plain(undefined), '');
});

test('a quote starts near your name', () => {
  const words = 'word '.repeat(60);
  const quote = lead([
    event('comment', T1, { m: 1, x: `${words}@${ME} please look` }),
  ]).quote;
  assert.match(quote, /^… (word )+@sam-reader please look$/);
  assert.ok(quote.length < 80);
  const inCode = event('review_comment', T1, {
    m: 1,
    x: 'Overall fine.',
    il: [{ p: 'a.py', x: `@${ME} why?`, u: '' }],
  });
  assert.equal(lead([inCode]).quote, `@${ME} why?`);
});

test('a hostile comment cannot make quoting slow', () => {
  for (const piece of [
    '[',
    '![',
    '[a](',
    '![](',
    '<a',
    '`',
    '> ',
    ' ',
    '_',
    '|-',
    '```',
  ]) {
    const start = performance.now();
    plain(piece.repeat(20000));
    assert.ok(performance.now() - start < 250, `slow on ${piece}`);
  }
});
