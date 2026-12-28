import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  REFERENCE,
  referenceAt,
  referenceTo,
} from '../../src/github_inbox/web/js/references.js';

const ATLAS = 'https://github.com/acme/atlas';
const HASH = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d';

/** @param {string} text */
const candidates = (text) => [...text.matchAll(REFERENCE)].map(([words]) => words);

test('what may be a reference', () => {
  assert.deepEqual(candidates('See #12, (ben#3) acme/atlas#4: GH-5 and #6/#7.'), [
    '#12',
    'ben#3',
    'acme/atlas#4',
    'GH-5',
    '#6',
    '#7',
  ]);
  assert.deepEqual(
    candidates(`${HASH} 1a2b3c4, ben@1a2b3c4d acme/atlas@${HASH}. 1234567`),
    [HASH, '1a2b3c4', 'ben@1a2b3c4d', `acme/atlas@${HASH}`, '1234567'],
  );
  assert.deepEqual(candidates('1a2b3c is short, #12b #a 1a2b3c4x dist/1a2b3c4'), []);
});

test('only what GitHub found is a reference', () => {
  const found = [
    { text: '#12', url: `${ATLAS}/pull/12` },
    { text: '1a2b3c4', url: `${ATLAS}/commit/${HASH}` },
    { text: 'ben@1a2b3c4', url: `https://github.com/ben/atlas/commit/${HASH}` },
  ];
  assert.equal(referenceAt('#12', found), found[0]);
  assert.equal(referenceAt('#1', found), undefined);
  assert.equal(referenceAt('acme/atlas#12', found), undefined);
  for (const length of [7, 12, 40])
    assert.equal(referenceAt(HASH.slice(0, length), found), found[1]);
  assert.equal(referenceAt(`ben@${HASH}`, found), found[2]);
  assert.equal(referenceAt('1a2b3c4fff', found), undefined, 'another commit');
  assert.equal(referenceAt('1234567', found), undefined);
});

test('commits that begin alike are told apart', () => {
  const other = `1a2b3c4${'f'.repeat(57)}`; // SHA-256
  const found = [HASH, other].map((hash) => ({
    text: '1a2b3c4',
    url: `${ATLAS}/commit/${hash}`,
  }));
  assert.equal(referenceAt(other, found), found[1]);
  assert.equal(referenceAt(HASH, found), found[0]);
});

test('addresses', () => {
  const found = [
    { text: '#12', url: `${ATLAS}/pull/12` },
    { text: '#12 (comment)', url: `${ATLAS}/pull/12#issuecomment-9` },
  ];
  assert.equal(referenceTo(`${ATLAS}/issues/12`, found), found[0]);
  assert.equal(referenceTo(`${ATLAS}/pull/12#issuecomment-9`, found), found[1]);
  assert.equal(referenceTo(`${ATLAS}/pull/123`, found), undefined);
});

test('a long word takes no time', () => {
  const start = performance.now();
  candidates(`${'a'.repeat(60_000)} ${'a/'.repeat(30_000)} ${'a-.'.repeat(20_000)}`);
  assert.ok(performance.now() - start < 1000);
});
