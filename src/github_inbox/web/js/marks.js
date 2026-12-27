/**
 * What each action writes down about a thread. judge.js gives these marks their meaning.
 *
 * @import {Mark} from './types.js'
 */

/** @typedef {'done' | 'read' | 'unread' | 'unsub' | 'resub' | 'wake' | 'back' | 'snooze'} Action */

/**
 * What an action changes about a thread.
 *
 * @param {Action} action
 * @param {Mark} mark
 * @param {string} now
 * @param {string} until For a snooze.
 * @returns {Mark}
 */
export function changeFor(action, mark, now, until = '') {
  switch (action) {
    case 'done':
      return { d: now, r: now, s: '', sa: '', n: 0 };
    case 'read':
      return { r: now, n: 0 };
    case 'unread':
      return { n: 1 };
    case 'unsub':
      return { x: now, r: now, s: '', sa: '', n: 0 };
    case 'resub':
      return { x: '' };
    case 'snooze':
      return { s: until, sa: now, r: now, x: '', n: 0 };
    case 'wake': // a snooze that ends now
      return { s: now, sa: mark.sa || now, n: 1 };
    case 'back':
      return { s: now, sa: now, n: 1 };
  }
}
