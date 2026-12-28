// Which steps the Back button takes back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveTo, PLACE, placeIn } from '../../src/github_inbox/web/js/places.js';
import { state } from '../../src/github_inbox/web/js/state.js';

/** @import {Entry} from '../../src/github_inbox/web/js/types.js' */
/** @typedef {import('../../src/github_inbox/web/js/places.js').Place} Place */

/** @param {Partial<Place>} [more] @returns {Place} */
const place = (more = {}) => ({ ...placeIn(state), tab: 'needs', ...more });
/** @param {Partial<Place>} [where] @param {Partial<Entry>} [more] @returns {Entry} */
const at = (where = {}, more = {}) => ({
  place: place(where),
  at: 2,
  home: where.openId ? 1 : null,
  passing: false,
  seen: null,
  ...more,
});

test('a place has only what says where you are', () => {
  assert.deepEqual(Object.keys(placeIn(state)), [...PLACE]);
});

test('drawing the same place again is no step', () => {
  assert.equal(moveTo(at({ openId: 'a' }), place({ openId: 'a' }), 'opened'), 'stay');
});

test('another list is a step, whatever was open', () => {
  for (const from of [
    at(),
    at({ openId: 'a' }),
    at({ openId: 'a' }, { passing: true }),
  ])
    for (const to of [{ tab: 'yours' }, { view: 'done' }, { repo: 'acme/atlas' }])
      assert.equal(
        moveTo(from, place(/** @type {Partial<Place>} */ (to)), 'opened'),
        'push',
      );
  const rules = at({ view: 'rules' });
  assert.equal(
    moveTo(rules, place({ view: 'rules', ruleRepo: 'x/y' }), 'opened'),
    'push',
  );
});

test('a thread that you pick is a step', () => {
  assert.equal(moveTo(at(), place({ openId: 'a' }), 'opened'), 'push');
  assert.equal(moveTo(at({ openId: 'a' }), place({ openId: 'b' }), 'opened'), 'push');
});

test('running through the list is one step', () => {
  const b = place({ openId: 'b' });
  assert.equal(moveTo(at(), b, 'step'), 'push');
  assert.equal(moveTo(at({ openId: 'a' }), b, 'step'), 'push'); // you picked that one
  assert.equal(moveTo(at({ openId: 'a' }, { passing: true }), b, 'step'), 'replace');
});

test('the next thread takes the place of the one that left', () => {
  assert.equal(moveTo(at({ openId: 'a' }), place({ openId: 'b' }), 'next'), 'replace');
});

test('closing a thread goes back to its list', () => {
  assert.equal(moveTo(at({ openId: 'a' }), place(), 'opened'), 'return');
  assert.equal(
    moveTo(at({ openId: 'a' }, { home: null }), place(), 'opened'),
    'replace',
  );
});

test('one search is one step', () => {
  assert.equal(moveTo(at(), place({ query: 'c', tab: 'all' }), 'opened'), 'push');
  const typing = at({ query: 'c', tab: 'all' });
  assert.equal(moveTo(typing, place({ query: 'co', tab: 'all' }), 'opened'), 'replace');
  assert.equal(moveTo(typing, place({ tab: 'all' }), 'opened'), 'push');
  const reading = at({ query: 'c', tab: 'all', openId: 'a' });
  assert.equal(moveTo(reading, place({ query: 'co', tab: 'all' }), 'opened'), 'push');
});
