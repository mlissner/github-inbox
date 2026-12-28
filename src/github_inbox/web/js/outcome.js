/**
 * What a reply will make of a thread. The page shows that before GitHub has the reply,
 * and _comment and _move in replies.py do the same once it has. If the reply is undone or
 * fails, the thread as it was is still there. No page in here.
 *
 * @import {Item, Mark, Reply, ThreadEvent} from './types.js'
 */
import { NOT_SNOOZED } from './marks.js';

/**
 * @param {Item} item
 * @param {Mark} mark
 * @param {Reply} reply
 * @param {string} me
 * @param {string} at
 * @returns {{item: Item, mark: Mark}}
 */
export function afterReply(item, mark, { text, move }, me, at) {
  /** @param {string} kind @param {string} [words] @returns {ThreadEvent} */
  const event = (kind, words = '') => ({
    kind,
    actor: me,
    at,
    text: words,
    url: '',
    bot: false,
    mentions_me: false,
    team: '',
    team_review: false,
    code_comments: [],
    code_comment_count: 0,
    commit_count: 0,
    context: false,
  });
  if (!text && !move) return { item, mark }; // it has just arrived
  const next = { ...item, events: [...item.events], my_last_action_at: at };
  if (text) next.events.push(event('comment', text));
  if (!move) return { item: next, mark };
  if (move === 'reopen') {
    next.events.push(event('reopened'));
    return { item: { ...next, state: 'open' }, mark };
  }
  next.events.push(event('closed'));
  const state = move === 'not_planned' ? 'not planned' : 'closed';
  return {
    item: { ...next, state, pull: null },
    mark: { ...mark, ...NOT_SNOOZED, keep_unread: false },
  };
}
