// Reactions in words, and what a click makes of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMOJI, whoReacted, withMine } from '../../src/github_inbox/web/js/emoji.js';

/** @import {ReactionGroup} from '../../src/github_inbox/web/js/types.js' */

/** @param {string[]} people @param {Partial<ReactionGroup>} [more] @returns {ReactionGroup} */
const hearts = (people, more = {}) => ({
  content: 'HEART',
  count: people.length + (more.mine ? 1 : 0),
  mine: false,
  people,
  ...more,
});

test('people are named, and the rest is counted', () => {
  assert.equal(whoReacted(hearts(['ana'])), 'ana');
  assert.equal(whoReacted(hearts(['ana'], { mine: true })), 'You and ana');
  assert.equal(whoReacted(hearts(['ana', 'ben', 'cleo'])), 'ana, ben and cleo');
  assert.equal(
    whoReacted(hearts(['ana', 'ben'], { count: 30 })),
    'ana, ben and 28 others',
  );
  assert.equal(whoReacted(hearts([], { count: 2 })), '2 people', 'deleted accounts');
});

test('a short form names a few, and never hides just one', () => {
  const four = hearts(['ana', 'ben', 'cleo'], { mine: true });
  assert.equal(whoReacted(four, 2), 'You, ana and 2 others');
  assert.equal(whoReacted(hearts(['ana', 'ben', 'cleo']), 2), 'ana, ben and cleo');
});

test('yours is added and taken back', () => {
  const before = { allowed: true, groups: [hearts(['ana'])] };
  const liked = withMine(before, 'THUMBS_UP', true);
  assert.deepEqual(
    liked.groups.map(({ content, count, mine }) => [content, count, mine]),
    [
      ['THUMBS_UP', 1, true],
      ['HEART', 1, false],
    ],
    'in the order of GitHub',
  );
  assert.deepEqual(withMine(liked, 'THUMBS_UP', false), before);
  const both = withMine(before, 'HEART', true);
  assert.deepEqual(both.groups, [hearts(['ana'], { mine: true })]);
  assert.deepEqual(withMine(both, 'HEART', true), both, 'twice is once');
  assert.deepEqual(withMine(before, 'EYES', false), before);
});

test('there are eight emoji', () => {
  assert.equal(new Set(EMOJI.map(([content]) => content)).size, 8);
});
