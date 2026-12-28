/**
 * What each action does to a thread's mark. The server decides (apply_action in
 * sync.py) and answers with the outcome; this is the same, so that the page can show it
 * without waiting. judge.js gives the marks their meaning.
 *
 * @import {Item, Mark} from './types.js'
 */

/** @typedef {'done' | 'read' | 'unread' | 'unsubscribe' | 'subscribe' | 'return' | 'snooze'} Action */

/** Nothing done yet. @type {Readonly<Mark>} */
export const UNMARKED = Object.freeze({
  done_until: '',
  read_until: '',
  snoozed_until: '',
  snoozed_at: '',
  returned_at: '',
  unsubscribed_at: '',
  keep_unread: false,
});

export const NOT_SNOOZED = { snoozed_until: '', snoozed_at: '', returned_at: '' };

/** The time up to which the page has shown a thread. @param {Item} item */
export const seenUntil = (item) =>
  item.events.reduce((at, event) => later(at, event.at), item.version);

/** The later of two times. @param {string} a @param {string} b */
export function later(a, b) {
  if (a > b) return a;
  return b;
}

/**
 * @param {Action} action
 * @param {Mark} mark
 * @param {Item} item
 * @param {string} now
 * @param {string} until For a snooze.
 * @returns {Mark}
 */
export function markAfter(action, mark, item, now, until = '') {
  const seen = seenUntil(item);
  const read = {
    ...mark,
    read_until: later(mark.read_until, seen),
    keep_unread: false,
  };
  switch (action) {
    case 'read':
      return read;
    case 'unread':
      return { ...mark, keep_unread: true };
    case 'done':
      return { ...read, ...NOT_SNOOZED, done_until: later(mark.done_until, seen) };
    case 'snooze':
      return {
        ...read,
        ...NOT_SNOOZED,
        snoozed_until: until,
        snoozed_at: seen,
        unsubscribed_at: '',
      };
    case 'unsubscribe':
      return { ...read, ...NOT_SNOOZED, unsubscribed_at: seen };
    case 'subscribe':
      return { ...mark, unsubscribed_at: '' };
    case 'return':
      return { ...mark, ...NOT_SNOOZED, returned_at: now, keep_unread: true };
  }
}
