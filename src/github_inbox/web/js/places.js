/**
 * Where you can be in the page, and which steps the browser's Back button takes back.
 * No page in here: history.js does the rest.
 *
 * @import {Entry, Way} from './types.js'
 */

/** The parts of the state that make up a place. A new filter belongs here too. */
export const PLACE = /** @type {const} */ ([
  'view',
  'tab',
  'kind',
  'repo',
  'query',
  'ruleRepo',
  'openId',
]);

/** @typedef {typeof PLACE[number]} Field */
/** @typedef {Pick<typeof import('./state.js').state, Field>} Place */

/** @param {Place} from @returns {Place} */
export const placeIn = (from) =>
  /** @type {Place} */ (Object.fromEntries(PLACE.map((field) => [field, from[field]])));

/**
 * Whether two places are the same, apart from some fields.
 *
 * @param {Place} a
 * @param {Place} b
 * @param {...Field} but
 */
const same = (a, b, ...but) =>
  PLACE.every((field) => but.includes(field) || a[field] === b[field]);

/** Whether two places show the same list, whatever is open beside it. @param {Place} a @param {Place} b */
export const sameList = (a, b) => same(a, b, 'openId');

/**
 * What a move does to the history.
 *
 * - `push`: Back leads to where you were.
 * - `replace`: Back skips where you were. Running through the list with j, or finishing one
 *   thread after the other, would otherwise fill the history with threads you passed.
 * - `return`: go back to the list that the thread was opened from.
 *
 * @param {Entry} from
 * @param {Place} to
 * @param {Way} way How the thread was opened, if one was.
 * @returns {'stay' | 'push' | 'replace' | 'return'}
 */
export function moveTo({ place, home, passing }, to, way) {
  if (same(place, to)) return 'stay';
  if (sameList(place, to)) {
    if (!to.openId) return home === null ? 'replace' : 'return';
    const passes = way === 'next' || (way === 'step' && passing);
    return place.openId && passes ? 'replace' : 'push';
  }
  // typing on is one search, however many times the list changes on the way
  const typing = place.query && to.query && !to.openId;
  return typing && same(place, to, 'query') ? 'replace' : 'push';
}
