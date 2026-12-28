// The sentences on the page: who did what, in words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../../src/github_inbox/web/js/judge.js';
import {
  alsoHappened,
  count,
  deed,
  earlierWords,
  leadOf,
  plain,
} from '../../src/github_inbox/web/js/words.js';
import { before, codeComment, event, item, ME, mark, NOW, pull } from './sample.js';

/** @import {Item, ThreadEvent} from '../../src/github_inbox/web/js/types.js' */

const T1 = before({ days: 3 });
const T2 = before({ days: 2 });
const T3 = before({ days: 1 });

/** @param {ThreadEvent[]} events @param {Partial<Item>} [more] */
const lead = (events, more) =>
  leadOf(
    item(more),
    events.map((e) => ({ event: e, kind: e.mentions_me ? 'mention' : e.kind })),
    ME,
  );
/** @param {Partial<Item>} more */
const also = (more) => {
  const rules = { defaults: { commits: 'all' }, repos: {} };
  return alsoHappened(
    judge(item({ relations: ['author'], ...more }), mark(), rules, ME, NOW),
  );
};

test('what is left out says how much of it is by bots', () => {
  /** @param {number} count @param {number} bots @param {Item['kind']} [kind] */
  const words = (count, bots, kind = 'issue') =>
    earlierWords(item({ kind, earlier: { count, bots, last_at: T1 } }));
  assert.equal(words(1, 0), '1 earlier comment');
  assert.equal(words(12, 0), '12 earlier comments');
  assert.equal(words(12, 3, 'pull'), '12 earlier comments and reviews, 3 by bots');
  assert.equal(words(2, 1), '2 earlier comments, 1 by a bot');
  assert.equal(words(1, 1, 'pull'), '1 earlier comment or review, by a bot');
  assert.equal(words(2, 2), '2 earlier comments, all by bots');
});

test('a mention explains a thread better than a newer comment', () => {
  const best = lead([
    event('comment', T1, {
      actor: 'ben-okafor',
      mentions_me: true,
      text: `@${ME} look`,
    }),
    event('comment', T3),
  ]);
  assert.deepEqual([best.who, best.text], ['ben-okafor', 'mentioned you']);
});

test('of equals, the newest leads', () => {
  const best = lead([
    event('comment', T1, { text: 'old' }),
    event('comment', T3, { text: 'new' }),
  ]);
  assert.equal(best.quote, 'new');
});

test('a sentence says whose thread it is', () => {
  /** @param {Partial<Item>} more */
  const text = (more) => deed(item(more), event('comment', T1), 'comment', ME);
  assert.equal(text({}), 'commented on this issue');
  assert.equal(text({ author: ME, kind: 'pull' }), 'commented on your pull request');
  assert.equal(text({ assignees: [ME] }), 'commented on the issue assigned to you');
});

test('a sentence spells out how much', () => {
  const it = item({ kind: 'pull' });
  /** @param {string} k @param {object} more */
  const text = (k, more) => deed(it, event(k, T1, more), k, ME);
  assert.equal(
    text('review_comment', { code_comment_count: 1 }),
    'left 1 code comment on this pull request',
  );
  assert.equal(
    text('review_comment', { code_comment_count: 3 }),
    'left 3 code comments on this pull request',
  );
  assert.equal(text('commits', {}), 'pushed a commit');
  assert.equal(text('commits', { commit_count: 4 }), 'pushed 4 commits');
  assert.equal(text('something_new', {}), 'updated this');
});

test('the rest is told in words, with names', () => {
  const lines = also({
    kind: 'pull',
    events: [
      event('comment', T1, { actor: 'cleo-park' }),
      event('comment', T1, { actor: 'dan-wu' }),
      event('comment', T2, { actor: 'eve-ito' }),
      event('commits', T2, { commit_count: 2 }),
      event('comment', T3, { mentions_me: true }),
      event('merged', T3, { actor: 'ben-okafor' }),
    ],
  });
  assert.deepEqual(lines, [
    '3 more comments from cleo-park, dan-wu and 1 other',
    '2 new commits',
    'merged by ben-okafor',
  ]);
});

test('a review you owe is mentioned when something else leads', () => {
  /** @type {Partial<Item>} */
  const asked = {
    kind: 'pull',
    pull: pull({ review_requested: true }),
    relations: ['reviewer'],
  };
  const request = event('review_requested', T1, { actor: 'ben-okafor' });
  assert.deepEqual(
    also({ ...asked, events: [request, event('comment', T2, { mentions_me: true })] }),
    ['ben-okafor asked for your review'],
  );
  assert.deepEqual(also({ ...asked, events: [request] }), []);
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
    event('comment', T1, { mentions_me: true, text: `${words}@${ME} please look` }),
  ]).quote;
  assert.match(quote, /^… (word )+@sam-reader please look$/);
  assert.ok(quote.length < 80);
  const inCode = event('review_comment', T1, {
    mentions_me: true,
    text: 'Overall fine.',
    code_comments: [codeComment({ text: `@${ME} why?` })],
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
