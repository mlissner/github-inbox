/**
 * The local server. Every request the page makes goes through here.
 *
 * @import {Update} from './types.js'
 */

/** @param {string} path @param {RequestInit} [options] */
async function request(path, options) {
  const response = await fetch(`/api/${path}`, options);
  if (!response.ok) throw new RequestError(response.status);
  return response.json();
}

export class RequestError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(`The app answered ${status}`);
    this.signedOut = status === 401 || status === 403;
  }
}

/** @param {string} path @param {object} [body] */
export const post = (path, body = {}) =>
  request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/**
 * What changed since a version. The server answers when something does, or after a while.
 *
 * @param {number} version 0 for everything.
 * @param {AbortSignal} signal
 * @returns {Promise<Update>}
 */
export const changesSince = (version, signal) =>
  request(`state?since=${version}`, { signal });
