/**
 * The local server. Every request the page makes goes through here, with the key that
 * signs it in. access.py says why that isn't a cookie.
 *
 * @import {ReactionContent, Reactions, ThreadEvent, Update} from './types.js'
 */

/** How long to wait for an app that is restarting, and between attempts. In ms. */
const RESTART = 30e3;
const RETRY = 250;
/** The server answers within 25 seconds, even when there is no news. In ms. */
const SILENCE = 45e3;

const KEY = 'github-inbox-key';

export class RequestError extends Error {
  /** @param {number} status @param {string} [reason] What the app says went wrong. */
  constructor(status, reason) {
    super(reason || `The app answered ${status}`);
    this.status = status;
    this.signedOut = status === 403;
  }
}

const ticketIn = () => new URLSearchParams(location.hash.slice(1)).get('ticket');

/** Whether the address has a ticket that wasn't used yet. */
export const hasTicket = () => Boolean(ticketIn());

/** The app opens the page with a ticket in its address, good for one key. */
async function signIn() {
  const ticket = ticketIn();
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

/**
 * Asks, and asks again while the app is stopping. It does nothing with a request that it
 * answers with a 503, so not even a change can happen twice.
 *
 * @param {string} path
 * @param {RequestInit} [options]
 */
async function request(path, options = {}) {
  signedIn ??= signIn().catch(() => {});
  await signedIn;
  const giveUp = Date.now() + RESTART;
  for (;;) {
    // read each time: when the app starts again, the tab that it opens stores a new key
    const key = localStorage.getItem(KEY) ?? '';
    const headers = { ...options.headers, Authorization: `Bearer ${key}` };
    const response = await fetch(`/api/${path}`, { ...options, headers });
    if (response.ok) return response.json();
    if (response.status !== 503 || Date.now() > giveUp) {
      const answer = await response.json().catch(() => null);
      throw new RequestError(response.status, answer?.error);
    }
    await new Promise((done) => setTimeout(done, RETRY));
  }
}

/** @param {string} path @param {object} [body] @param {RequestInit} [options] */
export const post = (path, body = {}, options = {}) =>
  request(path, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/**
 * The comments that a thread leaves out, oldest first. The app has them already, so this
 * costs no request to GitHub.
 *
 * @param {string} id
 * @returns {Promise<{events: ThreadEvent[]}>}
 */
export const earlierIn = (id) => request(`earlier?id=${encodeURIComponent(id)}`);

/** @typedef {{reactions: Record<string, Reactions>}} Found By the node_id of a text. */

/**
 * The reactions to some texts of a thread. The app asks GitHub for them each time.
 *
 * @param {string} id
 * @param {string[]} texts
 * @returns {Promise<Found>}
 */
export const reactionsIn = (id, texts) => post('reactions', { id, texts });

/**
 * Adds your reaction to a text or takes it back.
 *
 * @param {string} id
 * @param {string} text
 * @param {ReactionContent} content
 * @param {boolean} on
 * @returns {Promise<Found>}
 */
export const react = (id, text, content, on) =>
  post('react', { id, text, content, on });

/** @type {Promise<unknown>} */
let queue = Promise.resolve();
let unsaved = 0;

/** Whether something you did is still on its way to the server. */
export const saving = () => unsaved > 0;

/**
 * Changes run one after the other, so that a later one can't be overtaken.
 *
 * @template T
 * @param {() => Promise<T>} send
 * @returns {Promise<T>}
 */
export function inOrder(send) {
  unsaved++;
  const answer = queue.then(send);
  queue = answer
    .catch(() => {})
    .then(() => {
      unsaved--;
    });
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
  request(`state?since=${version}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(SILENCE)]),
  });

/**
 * Who can be mentioned in a repository. The app asks GitHub at most once a day.
 *
 * @param {string} repo
 * @returns {Promise<{people: import('./types.js').Mentionable[]}>}
 */
export const peopleIn = (repo) => request(`people?repo=${encodeURIComponent(repo)}`);
