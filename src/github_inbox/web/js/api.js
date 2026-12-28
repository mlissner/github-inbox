/**
 * The local server. Every request the page makes goes through here, with the key that
 * signs it in. access.py says why that isn't a cookie.
 *
 * @import {Update} from './types.js'
 */

const KEY = 'github-inbox-key';

export class RequestError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(`The app answered ${status}`);
    this.status = status;
    this.signedOut = status === 403;
  }
}

/** The app opens the page with a ticket in its address, good for one key. */
async function signIn() {
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket');
  if (!ticket) return;
  history.replaceState(null, '', location.pathname);
  const response = await fetch('/api/session', {
    method: 'POST',
    body: JSON.stringify({ ticket }),
  });
  // a link that was used before must not sign out a page that is signed in
  if (response.ok) localStorage.setItem(KEY, (await response.json()).key);
}

/** @type {Promise<void> | undefined} */
let signedIn;

/** @param {string} path @param {RequestInit} [options] */
async function request(path, options = {}) {
  signedIn ??= signIn().catch(() => {});
  await signedIn;
  // read each time: when the app starts again, the tab that it opens stores a new key
  const key = localStorage.getItem(KEY) ?? '';
  const headers = { ...options.headers, Authorization: `Bearer ${key}` };
  const response = await fetch(`/api/${path}`, { ...options, headers });
  if (!response.ok) throw new RequestError(response.status);
  return response.json();
}

/** @param {string} path @param {object} [body] @param {RequestInit} [options] */
export const post = (path, body = {}, options = {}) =>
  request(path, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/**
 * Changes run one after the other, so that a later one can't be overtaken.
 *
 * @template T
 * @param {() => Promise<T>} send
 * @returns {Promise<T>}
 */
export function inOrder(send) {
  const answer = queue.then(send);
  queue = answer.catch(() => {});
  return answer;
}

/**
 * What changed since a version. The server answers when something does, or after a while.
 *
 * @param {number} version 0 for everything.
 * @param {AbortSignal} signal
 * @returns {Promise<Update>}
 */
export const changesSince = (version, signal) =>
  request(`state?since=${version}`, { signal });
