// When snoozes end, and how times read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ago, iso, snoozeTimes } from '../../src/github_inbox/web/js/time.js';

/** @param {string} now Local time. */
const presets = (now) =>
  Object.fromEntries(
    snoozeTimes(new Date(now)).map(([label, until]) => {
      const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
      assert.deepEqual([until.getHours(), until.getMinutes()], [8, 0], label);
      return [
        label,
        `${until.getFullYear()}-${pad(until.getMonth() + 1)}-${pad(until.getDate())}`,
      ];
    }),
  );

test('the presets, from a Thursday just after midnight', () => {
  assert.deepEqual(presets('2026-12-24T00:45:00'), {
    Tomorrow: '2026-12-25',
    'In three days': '2026-12-27',
    'In seven days': '2026-12-31',
    'Next week': '2026-12-28',
    'In two weeks': '2027-01-07',
    'In one month': '2027-01-24',
  });
});

test('next week is the coming Monday, never today', () => {
  assert.equal(presets('2026-12-28T09:00:00')['Next week'], '2027-01-04');
  assert.equal(presets('2026-12-27T09:00:00')['Next week'], '2026-12-28');
});

test('one month from a date that the next month lacks is its last day', () => {
  assert.equal(presets('2027-01-31T12:00:00')['In one month'], '2027-02-28');
  assert.equal(presets('2028-01-30T12:00:00')['In one month'], '2028-02-29');
});

test('times read as how long ago', () => {
  const now = Date.parse('2026-03-10T15:00:00Z');
  /** @param {number} minutes */
  const text = (minutes) => ago(iso(now - minutes * 60e3), now);
  assert.equal(text(0.5), 'just now');
  assert.equal(text(-5), 'just now', 'clocks can differ');
  assert.equal(text(59), '59 min ago');
  assert.equal(text(60), '1 hr ago');
  assert.equal(text(60 * 24), '1 day ago');
  assert.equal(text(60 * 24 * 5), '5 days ago');
  assert.doesNotMatch(text(60 * 24 * 8), /ago/);
});

test('times are stored without fractions, as GitHub writes them', () => {
  assert.equal(iso(Date.UTC(2026, 0, 2, 3, 4, 5, 678)), '2026-01-02T03:04:05Z');
});
