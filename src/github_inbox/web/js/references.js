/**
 * Finds what a text says about issues, pull requests and commits among the references
 * that GitHub found in it. Anything else that looks like one, such as #1 in "we're #1"
 * or a number that could be a hash, stays as it is.
 *
 * @import {Reference} from './types.js'
 */

/**
 * What may be a reference: #12, name#12, owner/name#12, GH-12, a hash, name@hash or
 * owner/name@hash.
 */
export const REFERENCE =
  /(?<![\w@#.-])(?:[\w.-]+(?:\/[\w.-]+)?)?#\d+(?!\w)|(?<![\w/@#.-])(?:gh-\d+|(?:[\w.-]+(?:\/[\w.-]+)?@)?[\da-f]{7,64})(?!\w)/gi;

const SHORT = 7; // characters of a hash that GitHub shows

/**
 * The reference that these words are.
 *
 * @param {string} words
 * @param {Reference[]} references
 */
export function referenceAt(words, references) {
  const hash = words.match(/(?:^|@)([\da-f]{7,64})$/i)?.[1];
  if (!hash) return references.find(({ text }) => text === words);
  const short = words.slice(0, words.length - hash.length + SHORT);
  return references.find(
    ({ text, url }) => text === short && url.includes(`/${hash.toLowerCase()}`),
  );
}

/**
 * The reference that an address leads to. GitHub writes the address of a pull request
 * as /pull/12 also when the text has /issues/12.
 *
 * @param {string} address
 * @param {Reference[]} references
 */
export function referenceTo(address, references) {
  const wanted = sameForPulls(address);
  return references.find(({ url }) => sameForPulls(url) === wanted);
}

/** @param {string} url */
const sameForPulls = (url) => url.replace(/\/pull\/(\d+)/, '/issues/$1');
