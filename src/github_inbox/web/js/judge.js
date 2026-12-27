/**
 * Decides where a thread goes and whether it is unread. No page here, so tests can run it.
 *
 * @import {Box, Hit, Item, Mark, Rules, Tab, Thread} from './types.js'
 */
import { admittedAs, DIRECT, levelFor, reaches } from './rules.js';
import { leadOf } from './words.js';

/**
 * @param {Item} item
 * @param {Mark | undefined} mark
 * @param {Rules} rules
 * @param {string} me
 * @param {string} now
 * @returns {Thread}
 */
export function judge(item, mark = {}, rules, me, now) {
  /** @type {Hit[]} */
  const hits = item.ev
    .map((event) => ({ event, kind: admittedAs(item, event, rules, me) }))
    .filter((hit) => hit.kind);

  // New is what came after you last acted in the thread, on GitHub or here.
  const dealtWith = later(item.lm, mark.d);
  let fresh = hits.filter((hit) => hit.event.at > dealtWith);

  // A review you still owe stays new until you mark it done, even if you commented since.
  const request = openRequest(item, rules);
  const waiting = Boolean(request && !((mark.d ?? '') >= request.at));
  if (request && waiting && !fresh.some((hit) => hit.event === request)) {
    fresh = [{ event: request, kind: 'review_requested' }, ...fresh];
  }

  const { box, woke, early } = place(mark, fresh, hits, now);
  if (box === 'inbox' && !fresh.length) {
    // back from a snooze with nothing new: show what it was about
    fresh = hits.length
      ? hits.slice(-1)
      : item.ev.slice(-1).map((event) => ({ event, kind: event.k }));
  }

  const shown = [fresh, hits].find((list) => list.length) ?? othersEvents(item, me);
  const lead = leadOf(item, shown, me);
  const newest = shown.reduce((at, hit) => later(at, hit.event.at), '');
  const read = mark.r ?? '';
  const unread =
    box === 'inbox' &&
    (Boolean(mark.n) ||
      (woke ? read <= (mark.s ?? '') : fresh.some((hit) => hit.event.at > read)));
  return {
    item,
    mark,
    box,
    tab: tabOf(item, box, waiting, lead.kind),
    shown,
    lead,
    at: (woke && mark.s) || newest || item.u,
    unread,
    waiting,
    woke,
    early,
  };
}

/** @param {string | undefined} a @param {string | undefined} b */
function later(a = '', b = '') {
  return a > b ? a : b;
}

/** @param {Item} item @param {Rules} rules */
function openRequest(item, rules) {
  if (!item.pend || !reaches(levelFor(rules, item.r, 'review_requested'), 1))
    return undefined;
  return item.ev.findLast((event) => event.k === 'review_requested');
}

/**
 * @param {Mark} mark
 * @param {Hit[]} fresh
 * @param {Hit[]} hits
 * @param {string} now
 * @returns {{box: Box, woke: boolean, early: boolean}}
 */
function place(mark, fresh, hits, now) {
  /** Something aimed at you gets through a snooze or an unsubscribe. @param {string} [since] */
  const calledSince = (since = '') =>
    fresh.some((hit) => DIRECT.has(hit.kind ?? '') && hit.event.at > since);
  const snoozing = Boolean(mark.s && mark.s > now);
  const snoozeOver = Boolean(mark.d && mark.d > (mark.sa ?? '')); // done since
  /** @param {Box} box */
  const quiet = (box) => ({ box, woke: false, early: false });

  if (mark.x && !calledSince(mark.x)) return quiet('unsub');
  if (snoozing && !calledSince(mark.sa)) return quiet('snoozed');
  if (mark.s && !snoozeOver) return { box: 'inbox', woke: !snoozing, early: snoozing };
  if (fresh.length) return quiet('inbox');
  return quiet(hits.length ? 'done' : 'filtered');
}

/** @param {Item} item @param {string} me @returns {Hit[]} */
const othersEvents = (item, me) =>
  item.ev
    .filter((event) => !event.old && event.w !== me)
    .map((event) => ({ event, kind: null }));

/**
 * @param {Item} item
 * @param {Box} box
 * @param {boolean} waiting
 * @param {string | null} kind
 * @returns {Tab}
 */
function tabOf(item, box, waiting, kind) {
  const open = item.st === 'open' || item.st === 'draft';
  const verdict = kind === 'changes_requested' || kind === 'approved';
  const needsYou =
    waiting ||
    kind === 'mention' ||
    kind === 'assigned' ||
    item.k === 'ci' ||
    (verdict && open && item.rel.includes('author'));
  if (box === 'inbox' && needsYou) return 'needs';
  return item.rel.length ? 'yours' : 'watching';
}
