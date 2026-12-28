// Finding the mention that is being written, and whom to suggest for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mentionAt,
  peopleHere,
  suggest,
} from '../../src/github_inbox/web/js/mentions.js';
import { before, event, item, ME, pull } from './sample.js';

/** The mention where the | is. @param {string} text */
const at = (text) => mentionAt(text.replace('|', ''), text.indexOf('|'));

test('a mention begins with an @ of its own', () => {
  assert.deepEqual(at('@|'), { start: 0, end: 1, query: '' });
  assert.deepEqual(at('Hi @an|'), { start: 3, end: 6, query: 'an' });
  assert.deepEqual(at('Hi\n(@an|a, ok'), { start: 4, end: 8, query: 'an' });
  assert.deepEqual(at('@acme/ma|'), { start: 0, end: 8, query: 'acme/ma' });
  assert.deepEqual(at('@ac|me/maps x'), { start: 0, end: 10, query: 'ac' });
  for (const text of ['|@ana', 'Hi|', 'me@an|', '@ana |', 'a/@an|', '@@an|', '@a.b|']) {
    assert.equal(at(text), undefined, text);
  }
});

test('code has no mentions', () => {
  assert.equal(at('Use `@prop|'), undefined);
  assert.equal(at('Use `a @prop|`'), undefined);
  assert.equal(at('```py\n@prop|'), undefined);
  assert.equal(at('~~~~\n~~~\n@prop|'), undefined);
  assert.equal(at('`a` and @an|')?.query, 'an');
  assert.equal(at('```py\n@prop\n```\n@an|')?.query, 'an');
});

const T1 = before({ days: 3 });
const T2 = before({ days: 2 });
const T3 = before({ days: 1 });

test('the last to do something come first, without bots and git names', () => {
  const thread = item({
    author: 'ben-okafor',
    assignees: ['dov-stern', 'ben-okafor'],
    pull: pull({ reviewers: ['eva-lind', ME] }),
    events: [
      event('comment', T1, { actor: 'cleo-park' }),
      event('comment', T1, { actor: 'ana-lopez' }),
      event('comment', T2, { actor: 'cleo-park' }),
      event('comment', T2, { actor: 'helper[bot]', bot: true }),
      event('comment', T2, { actor: 'ghost' }),
      event('commits', T3, { actor: 'Fay' }),
      event('comment', T3, { actor: ME }),
    ],
  });
  assert.deepEqual(peopleHere(thread, ME), [
    'cleo-park',
    'ana-lopez',
    'ben-okafor',
    'eva-lind',
    'dov-stern',
  ]);
  const outline = item({
    author: '',
    events: [event('other', T1, { actor: 'GitHub' })],
  });
  assert.deepEqual(peopleHere(outline, ME), []);
});

const PEOPLE = [
  ['ana-lopez', 'Ana López'],
  ['ben-okafor', 'Ben Okafor'],
  ['mapfan', ''],
  ['zed', 'Lola Zed'],
  [ME, 'Sam Reader'],
].map(([handle, name]) => ({ handle, name, avatar: '', team: false }));
const TEAM = { handle: 'acme/maps', name: 'Cartography', avatar: '', team: true };

/** @param {string} query @param {string[]} [here] */
const names = (query, here = []) =>
  suggest(query, here, [TEAM, ...PEOPLE], ME).map(({ handle }) => handle);

test('people in the thread, then others, then teams, and never you', () => {
  assert.deepEqual(names('', ['Zed', 'newcomer']), [
    'zed',
    'newcomer',
    'ana-lopez',
    'ben-okafor',
    'mapfan',
    'acme/maps',
  ]);
  assert.deepEqual(names('sam'), []);
  assert.deepEqual(
    suggest('', ['Zed'], PEOPLE, ME).map(({ name, here }) => [name, here])[0],
    ['Lola Zed', true],
  );
});

test('usernames, names and teams match, beginnings first', () => {
  assert.deepEqual(names('lo'), ['ana-lopez', 'zed']);
  assert.deepEqual(names('LÓPEZ'), ['ana-lopez']);
  assert.deepEqual(names('okaf', ['mapfan']), ['ben-okafor']);
  assert.deepEqual(names('map'), ['mapfan', 'acme/maps']);
  assert.deepEqual(names('acme/m'), ['acme/maps']);
  assert.deepEqual(names('an', ['stan']), ['ana-lopez', 'stan', 'mapfan']);
  assert.deepEqual(names('nobody'), []);
});

test('a complete username comes first', () => {
  assert.deepEqual(names('ana', ['ana-b', 'ana']), ['ana', 'ana-b', 'ana-lopez']);
});

test('the list stays short', () => {
  const many = Array.from({ length: 30 }, (_, i) => `p${i}`);
  assert.equal(names('p', many).length, 8);
});
