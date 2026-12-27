// Which level applies, and what it lets in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  admittedAs,
  KINDS,
  kindsOf,
  levelFor,
  levelsOf,
  repoKey,
} from '../../src/github_inbox/web/js/rules.js';
import { event, item, ME, NOW } from './sample.js';

const RULES = { def: {}, repos: {} };
/** @param {string[]} rel @param {Partial<import('../../src/github_inbox/web/js/types.js').ThreadEvent>} what @param {import('../../src/github_inbox/web/js/types.js').Rules} [rules] */
const admitted = (rel, { k = 'comment', ...more }, rules = RULES) =>
  admittedAs(item({ rel }), event(k, NOW, more), rules, ME);

test("a repository's own level wins, then your default, then the built-in one", () => {
  const rules = { def: { comment: 'mine' }, repos: { acme_atlas: { comment: 'all' } } };
  assert.equal(levelFor(rules, 'acme/atlas', 'comment'), 'all');
  assert.equal(levelFor(rules, 'acme/globe', 'comment'), 'mine');
  assert.equal(levelFor(rules, '', 'comment'), 'mine');
  assert.equal(levelFor(RULES, 'acme/globe', 'comment'), 'inv');
});

test('an empty or unknown level falls through', () => {
  const rules = { def: { comment: 'all' }, repos: { acme_atlas: { comment: '' } } };
  assert.equal(levelFor(rules, 'acme/atlas', 'comment'), 'all');
  assert.equal(
    levelFor({ def: { comment: 'loud' }, repos: {} }, 'a/b', 'comment'),
    'inv',
  );
});

test('repositories with punctuation in their name keep their rules', () => {
  assert.equal(repoKey('acme/free.law-x'), 'acme_free_law-x');
});

test('each level reaches as far as it says', () => {
  /** @param {string} level */
  const reach = (level) => {
    const rules = { def: { comment: level }, repos: {} };
    return [['author'], ['commented'], []].map(
      (rel) => admitted(rel, {}, rules) !== null,
    );
  };
  assert.deepEqual(reach('all'), [true, true, true]);
  assert.deepEqual(reach('inv'), [true, true, false]);
  assert.deepEqual(reach('mine'), [true, false, false]);
  assert.deepEqual(reach('off'), [false, false, false]);
});

test('what is aimed at you counts in any thread, unless you turn it off', () => {
  assert.equal(admitted([], { m: 1 }), 'mention');
  const off = { def: { mention: 'off' }, repos: {} };
  assert.equal(admitted([], { m: 1 }, off), null);
  assert.equal(admitted(['author'], { m: 1 }, off), 'comment', 'it is still a comment');
});

test('bots are limited to your own threads, even when they mention you', () => {
  assert.equal(admitted(['author'], { b: 1 }), 'comment');
  assert.equal(admitted(['commented'], { b: 1 }), null);
  assert.equal(admitted(['commented'], { b: 1, m: 1 }), null);
  const all = { def: { bots: 'all' }, repos: {} };
  assert.equal(admitted(['commented'], { b: 1 }, all), 'comment');
});

test('one event can fall under several kinds', () => {
  assert.deepEqual(kindsOf(event('comment', NOW, { m: 1, tm: 'maps' })), [
    'mention',
    'team_mention',
    'comment',
  ]);
  assert.deepEqual(kindsOf(event('team_mention', NOW, { tm: 'maps', rq: 1 })), [
    'team_mention',
  ]);
  assert.deepEqual(kindsOf(event('own', NOW)), []);
  assert.deepEqual(kindsOf(event('constructor', NOW)), []);
});

test('every kind starts at a level that it offers', () => {
  assert.equal(new Set(KINDS.map((kind) => kind.key)).size, KINDS.length);
  for (const kind of KINDS) {
    const offered = levelsOf(kind).map(([level]) => level);
    assert.ok(offered.includes(kind.level), kind.key);
  }
});
