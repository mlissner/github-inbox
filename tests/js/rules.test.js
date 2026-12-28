// Which level applies, and what it lets in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  admittedAs,
  KINDS,
  kindsOf,
  levelFor,
  levelsOf,
} from '../../src/github_inbox/web/js/rules.js';
import { event, item, ME, NOW } from './sample.js';

const RULES = { defaults: {}, repos: {} };
/** @param {string[]} relations @param {Partial<import('../../src/github_inbox/web/js/types.js').ThreadEvent>} what @param {import('../../src/github_inbox/web/js/types.js').Rules} [rules] */
const admitted = (relations, { kind = 'comment', ...more }, rules = RULES) =>
  admittedAs(item({ relations }), event(kind, NOW, more), rules, ME);

test("a repository's own level wins, then your default, then the built-in one", () => {
  const rules = {
    defaults: { comment: 'mine' },
    repos: { 'acme/atlas': { comment: 'all' } },
  };
  assert.equal(levelFor(rules, 'acme/atlas', 'comment'), 'all');
  assert.equal(levelFor(rules, 'acme/globe', 'comment'), 'mine');
  assert.equal(levelFor(rules, '', 'comment'), 'mine');
  assert.equal(levelFor(RULES, 'acme/globe', 'comment'), 'inv');
});

test('an empty or unknown level falls through', () => {
  const rules = {
    defaults: { comment: 'all' },
    repos: { 'acme/atlas': { comment: '' } },
  };
  assert.equal(levelFor(rules, 'acme/atlas', 'comment'), 'all');
  assert.equal(
    levelFor({ defaults: { comment: 'loud' }, repos: {} }, 'a/b', 'comment'),
    'inv',
  );
});

test('each level reaches as far as it says', () => {
  /** @param {string} level */
  const reach = (level) => {
    const rules = { defaults: { comment: level }, repos: {} };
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
  assert.equal(admitted([], { mentions_me: true }), 'mention');
  const off = { defaults: { mention: 'off' }, repos: {} };
  assert.equal(admitted([], { mentions_me: true }, off), null);
  assert.equal(
    admitted(['author'], { mentions_me: true }, off),
    'comment',
    'it is still a comment',
  );
});

test('bots are limited to your own threads, even when they mention you', () => {
  assert.equal(admitted(['author'], { bot: true }), 'comment');
  assert.equal(admitted(['commented'], { bot: true }), null);
  assert.equal(admitted(['commented'], { bot: true, mentions_me: true }), null);
  const all = { defaults: { bots: 'all' }, repos: {} };
  assert.equal(admitted(['commented'], { bot: true }, all), 'comment');
});

test('one event can fall under several kinds', () => {
  assert.deepEqual(
    kindsOf(event('comment', NOW, { mentions_me: true, team: 'maps' })),
    ['mention', 'team_mention', 'comment'],
  );
  assert.deepEqual(
    kindsOf(event('team_mention', NOW, { team: 'maps', team_review: true })),
    ['team_mention'],
  );
  assert.deepEqual(kindsOf(event('something_new', NOW)), []);
  assert.deepEqual(kindsOf(event('constructor', NOW)), []);
});

test('every kind starts at a level that it offers', () => {
  assert.equal(new Set(KINDS.map((kind) => kind.key)).size, KINDS.length);
  for (const kind of KINDS) {
    const offered = levelsOf(kind).map(([level]) => level);
    assert.ok(offered.includes(kind.level), kind.key);
  }
});
