import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  expires,
  imageAt,
  isForLight,
  nameOf,
} from '../../src/github_inbox/web/js/images.js';

const ID = '01234567-89ab-cdef-0123-456789abcdef';
const SIGNED = `https://private-user-images.githubusercontent.com/12/34-${ID}.png`;
const COPY = 'https://camo.githubusercontent.com/1a2b/3c4d';

test('an uploaded image is found by its id', () => {
  const images = [{ source: SIGNED, address: `${SIGNED}?jwt=abc` }];
  for (const source of [
    `https://github.com/user-attachments/assets/${ID}`,
    `https://github.com/acme/atlas/assets/12/${ID.toUpperCase()}`,
    `https://user-images.githubusercontent.com/12/34-${ID}.png`,
  ]) {
    assert.equal(imageAt(source, images), `${SIGNED}?jwt=abc`, source);
  }
  assert.equal(imageAt(`https://example.com/${ID}`, images), undefined);
});

test('an image from elsewhere is found by its address', () => {
  const images = [{ source: 'https://example.com/a map.png?b=1', address: COPY }];
  assert.equal(imageAt('https://example.com/a%20map.png?b=1', images), COPY);
  assert.equal(imageAt('https://example.com/a%20map.png?b=1#top', images), COPY);
  assert.equal(imageAt('https://example.com/a%20map.png?b=2', images), undefined);
});

test('what is no address has no name and no image', () => {
  assert.equal(nameOf('x'), '');
  assert.ok(!imageAt('x', [{ source: 'y', address: COPY }]));
});

test('only the addresses of uploaded images expire', () => {
  assert.ok(expires(`${SIGNED}?jwt=abc`));
  assert.ok(!expires(COPY));
});

test('images for light pages are known by their ending', () => {
  assert.ok(isForLight('https://example.com/a.png#gh-light-mode-only'));
  assert.ok(!isForLight('https://example.com/a.png#gh-dark-mode-only'));
});
