// The order of the sections, and which one comes after another.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../../src/github_inbox/web/js/judge.js';
import { isIn, nameOf, sectionAfter } from '../../src/github_inbox/web/js/sections.js';
import { inbox, ME, mark, NOW, rules } from './sample.js';

const threads = inbox(NOW).map((item) => judge(item, mark(), rules(), ME, NOW));
const [needs, , yours, , watching] = threads;

test('the next section is the first one with something in it', () => {
  assert.equal(sectionAfter('needs', threads), 'yours');
  assert.equal(sectionAfter('yours', threads), 'watching');
  assert.equal(sectionAfter('watching', threads), 'all');
  assert.equal(sectionAfter('needs', [watching]), 'watching');
});

test('it never goes back, and ends at All', () => {
  assert.equal(sectionAfter('yours', [needs]), 'all');
  assert.equal(sectionAfter('watching', [needs, yours]), 'all');
  assert.equal(sectionAfter('needs', []), 'all');
});

test('only what is in the inbox is in a section', () => {
  assert.equal(isIn(yours, 'yours'), true);
  assert.equal(isIn(yours, 'needs'), false);
  assert.equal(isIn(yours, 'all'), true);
  const done = { ...yours, box: /** @type {const} */ ('done') };
  assert.equal(isIn(done, 'yours'), false);
  assert.equal(isIn(done, 'all'), false);
  assert.equal(sectionAfter('needs', [done]), 'all');
});

test('a section has the name that its button has', () => {
  assert.equal(nameOf('yours'), 'Your threads');
});
