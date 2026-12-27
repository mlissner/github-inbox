/**
 * Decides where a thread goes and whether it is unread. No page here, so tests can run it.
 *
 * @import {Box, Hit, Item, Mark, Rules, Tab, Thread} from './types.js'
 */

import { later } from './marks.js';
import { admittedAs, DIRECT, levelFor, reaches } from './rules.js';
import { leadOf } from './words.js';

/**
 * @param {Item} item
 * @param {Mark} mark
 * @param {Rules} rules
 * @param {string} me
 * @param {string} now
 * @returns {Thread}
 */
export function judge(item, mark, rules, me, now) {
  /** @type {Hit[]} */
  const hits = item.events
    .map((event) => ({ event, kind: admittedAs(item, event, rules, me) }))
    .filter((hit) => hit.kind);

  // New is what came after you last acted in the thread, on GitHub or here.
  const dealtWith = later(item.my_last_action_at, mark.done_until);
  let fresh = hits.filter((hit) => hit.event.at > dealtWith);

  // A review you still owe stays new until you mark it done, even if you commented since.
  const request = openRequest(item, rules);
  const waiting = request !== undefined && mark.done_until < request.at;
  if (waiting && !fresh.some((hit) => hit.event === request)) {
    fresh = [{ event: request, kind: 'review_requested' }, ...fresh];
  }

  const { box, returned, early } = place(mark, fresh, hits, now);
  if (box === 'inbox' && !fresh.length) {
    // back from a snooze with nothing new: show what it was about
    fresh = hits.length
      ? hits.slice(-1)
      : item.events.slice(-1).map((event) => ({ event, kind: event.kind }));
  }

  const shown = [fresh, hits].find((list) => list.length) ?? othersEvents(item, me);
  const lead = leadOf(item, shown, me);
  const newest = shown.reduce((at, hit) => later(at, hit.event.at), '');
  // a snooze that just ended: the server will say so too, in a moment
  const justEnded = returned !== '' && mark.returned_at === '';
  const unread =
    mark.keep_unread ||
    justEnded ||
    fresh.some((hit) => hit.event.at > mark.read_until);
  return {
    item,
    mark,
    box,
    tab: tabOf(item, box, waiting, lead.kind),
    shown,
    lead,
    at: later(returned, newest) || item.updated_at,
    unread: box === 'inbox' && unread,
    waiting,
    back: returned !== '',
    early,
  };
}

/** @param {Item} item @param {Rules} rules */
function openRequest(item, rules) {
  const asked = item.pull?.review_requested;
  if (!asked || !reaches(levelFor(rules, item.repo, 'review_requested'), 1)) {
    return undefined;
  }
  return item.events.findLast((event) => event.kind === 'review_requested');
}

/**
 * @param {Mark} mark
 * @param {Hit[]} fresh
 * @param {Hit[]} hits
 * @param {string} now
 * @returns {{box: Box, returned: string, early: boolean}} With when it returned, if it did.
 */
function place(mark, fresh, hits, now) {
  /** Something aimed at you gets through a snooze or an unsubscribe. @param {string} since */
  const calledSince = (since) =>
    fresh.some((hit) => DIRECT.has(hit.kind ?? '') && hit.event.at > since);
  /** @param {Box} box */
  const plainly = (box) => ({ box, returned: '', early: false });

  if (mark.unsubscribed_at && !calledSince(mark.unsubscribed_at)) {
    return plainly('unsub');
  }
  if (mark.snoozed_until > now) {
    if (!calledSince(mark.snoozed_at)) return plainly('snoozed');
    return { box: 'inbox', returned: '', early: true };
  }
  const returned = mark.returned_at || mark.snoozed_until;
  if (returned) return { box: 'inbox', returned, early: false };
  if (fresh.length) return plainly('inbox');
  return plainly(hits.length ? 'done' : 'filtered');
}

/** @param {Item} item @param {string} me @returns {Hit[]} */
const othersEvents = (item, me) =>
  item.events
    .filter((event) => !event.context && event.actor !== me)
    .map((event) => ({ event, kind: null }));

/**
 * @param {Item} item
 * @param {Box} box
 * @param {boolean} waiting
 * @param {string | null} kind
 * @returns {Tab}
 */
function tabOf(item, box, waiting, kind) {
  const open = item.state === 'open' || item.state === 'draft';
  const verdict = kind === 'changes_requested' || kind === 'approved';
  const needsYou =
    waiting ||
    kind === 'mention' ||
    kind === 'assigned' ||
    item.kind === 'run' ||
    (verdict && open && item.relations.includes('author'));
  if (box === 'inbox' && needsYou) return 'needs';
  return item.relations.length ? 'yours' : 'watching';
}
