/**
 * Finds what a text says about issues, pull requests and commits among the references
 * that GitHub found in it. Anything else that looks like one, such as a number that could
 * be a hash, stays as it is.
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
 * The reference that these words are. GitHub may show other words for it, such as #12
 * for the owner/name#12 of the same repository, so where it leads counts too.
 *
 * @param {string} words
 * @param {Reference[]} references
 */
export function referenceAt(words, references) {
  const [, place, mark, what] = words.match(/^(?:(.+)([#@]))?(.+)$/) ?? [];
  if (!place) {
    const isHash = /^[\da-f]{7,64}$/.test(words);
    const text = isHash ? words.slice(0, SHORT) : words;
    return references.find(
      (found) =>
        found.text === text && (!isHash || found.url.includes(`/commit/${words}`)),
    );
  }
  const repo = place.includes('/') ? place : `${place}/[^/]+`;
  const page = mark === '#' ? `(?:issues|pull)/${what}$` : `commit/${what}`;
  const leads = new RegExp(
    `^https://github\\.com/${repo.replaceAll('.', '\\.')}/${page}`,
    'i',
  );
  return references.find(({ text, url }) => text === words || leads.test(url));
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
