/**
 * Makes the browser's Back and Forward buttons work, and keeps your place when the page
 * loads again.
 *
 * The history follows the state: after each drawing, record() compares the two. The
 * browser gets only the number of an entry. What the number means is in sessionStorage,
 * which is this tab's own, because an address or a title with a repository's name would
 * stay in the browser's history and may be synced to other devices.
 *
 * @import {Entry, Seen, Spot} from './types.js'
 */
import { arrive } from './actions.js';
import { hasTicket } from './api.js';
import { $, $as, focusOn } from './dom.js';
import { moveTo, placeIn, sameList } from './places.js';
import { closePopover } from './popover.js';
import { state, threadOf } from './state.js';
import { say } from './toast.js';

const SAVED = 'github-inbox-history';
const MOST = 100; // browsers remember 50 steps for a tab

/** By number. @type {Map<number, Entry>} */
let entries = new Map();
/** The number of the entry you are at; 0 until the page has started. */
let current = 0;
/** Whether the page has asked the browser to go back, which takes a moment. */
let returning = false;

/** Runs when the history has changed the place. */
let onArrival = () => {};

/** @type {Spot} */
const TOP = { row: -1, offset: 0 };

/** How things look, as of the last drawing. @type {Seen} */
const seen = {
  list: TOP,
  thread: 0,
  focus: '',
  limit: state.limit,
  readBefore: '',
  checked: [],
};

/** Notes what a drawing may change: how far you scrolled, and what has the focus. */
export function look() {
  const active = document.activeElement;
  // where a thread covers the list, the list has no position, so keep the last one
  if (!covered()) seen.list = spot();
  seen.thread = $('thread').scrollTop;
  seen.focus = (active instanceof HTMLElement && active.dataset.focus) || '';
}

const covered = () => $('main').offsetHeight === 0;

const rows = () => [...$('list').querySelectorAll('.row')];
/** How far a row is below the top of the list. @param {Element} row */
const below = (row) =>
  row.getBoundingClientRect().top - $('main').getBoundingClientRect().top;

/**
 * Where the list is. Pixels alone won't do: a list that became wider or narrower has rows
 * of another height, so the same distance leads to other rows.
 *
 * @returns {Spot}
 */
function spot() {
  const { scrollTop } = $('main');
  const all = rows();
  const row = all.findIndex((one) => below(one) + one.clientHeight > 0);
  // near the top, whatever is new there should show
  if (row <= 0) return { row: -1, offset: scrollTop };
  return { row, offset: below(all[row]) };
}

/** Puts the list back to where it was. */
export function keepScroll() {
  const { row, offset } = seen.list;
  const all = rows();
  const first = all[Math.min(row, all.length - 1)];
  if (!first) {
    $('main').scrollTop = offset;
    return;
  }
  // The browser only guesses the height of a row that wasn't in sight yet, and would move
  // the list when it finds out. After a frame it remembers the real ones.
  $('list').classList.add('measured');
  $('main').scrollTop += below(first) - offset;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => $('list').classList.remove('measured')),
  );
}

/** Makes the history match what is on the screen now. */
export function record() {
  if (current && !returning) follow();
  seen.limit = state.limit;
  seen.readBefore = state.readBefore;
  seen.checked = [...state.checked];
}

function follow() {
  const from = here();
  const place = placeIn(state);
  const move = moveTo(from, place, state.way);
  if (move === 'stay') return;
  if (move === 'replace') {
    from.place = place;
    from.passing = state.way !== 'opened';
    return;
  }
  from.seen = { ...seen };
  if (move === 'return') {
    returning = true;
    history.go(Number(from.home) - from.at);
    return;
  }
  // the browser forgets what was ahead
  for (const [number, { at }] of entries) if (at > from.at) entries.delete(number);
  const listAt = from.place.openId ? from.home : from.at;
  add({
    place,
    at: from.at + 1,
    home: place.openId && sameList(from.place, place) ? listAt : null,
    passing: Boolean(place.openId) && state.way !== 'opened',
    seen: null,
  });
  history.pushState(current, '');
  save();
}

function here() {
  const entry = entries.get(current);
  if (!entry) throw new Error(`There is no place ${current}`);
  return entry;
}

/** @param {Entry} entry */
function add(entry) {
  current = Math.max(0, ...entries.keys()) + 1;
  entries.set(current, entry);
  for (const number of [...entries.keys()].slice(0, -MOST)) entries.delete(number);
}

const save = () =>
  sessionStorage.setItem(SAVED, JSON.stringify({ entries: [...entries] }));

/** Takes the entry that the browser is at for the place on the screen. @param {number} at */
function claim(at) {
  add({ place: placeIn(state), at, home: null, passing: false, seen: null });
  history.replaceState(current, '', location.pathname);
  save();
}

/** The browser went to another entry. @param {PopStateEvent} event */
function onMove(event) {
  if (!current) return; // still loading, which ends at the right place
  if (returning) {
    returning = false;
    if (entries.has(event.state)) current = event.state;
    else claim(here().at);
    record(); // you may have moved on in the meantime
    return;
  }
  if (hasTicket()) return; // main.js loads the page again for it
  const from = here();
  look();
  from.seen = { ...seen };
  const to = entries.get(event.state);
  if (!to) return claim(from.at + 1);
  current = event.state;
  goTo(to, !sameList(from.place, to.place));
}

/** @param {Entry} entry @param {boolean} otherList */
function goTo({ place, seen: then }, otherList) {
  closePopover({ giveBackFocus: false });
  $as('help', HTMLDialogElement).close();
  $as('picture', HTMLDialogElement).close();
  const wasCovered = covered();
  if (otherList) {
    state.checked.clear();
    state.limit = then?.limit ?? state.limit;
  }
  arrive(place, then?.readBefore);
  onArrival();
  if (place.openId && !state.openId) sayGone();
  // a list that stayed in sight stays as it is
  if (otherList || wasCovered) seen.list = then?.list ?? TOP;
  keepScroll();
  if (state.openId) $('thread').scrollTop = then?.thread ?? 0;
  if (then?.focus && focusOn(then.focus)) return;
  const active = document.activeElement;
  if (active !== document.body && active?.checkVisibility()) return;
  if (!state.openId) $('main').focus({ preventScroll: true });
  else focusOn('details:title');
}

const sayGone = () => say('That thread is no longer here.');

/**
 * Starts keeping the history. A page that loads again goes back to where it was; a new one
 * starts where the state says. Call it once the threads are there, before they are drawn.
 *
 * @param {() => void} arrival Runs when Back, Forward or loading again has changed the place.
 */
export function startHistory(arrival) {
  onArrival = arrival;
  const saved = sessionStorage.getItem(SAVED);
  if (saved) entries = new Map(JSON.parse(saved).entries);
  const entry = entries.get(history.state);
  if (entry) resume(entry);
  // a tab that was used before may have entries that are still behind this one
  else claim(Math.max(0, ...[...entries.values()].map(({ at }) => at)) + 1);
  addEventListener('popstate', onMove);
  addEventListener('pagehide', () => {
    look();
    if (!returning) here().seen = { ...seen };
    save();
  });
}

/** @param {Entry} entry */
function resume({ place, seen: then }) {
  current = history.state;
  Object.assign(state, place);
  onArrival();
  if (place.openId && !threadOf(place.openId)) sayGone();
  if (!then) return;
  state.limit = then.limit;
  state.readBefore = then.readBefore;
  state.checked = new Set(then.checked.filter((id) => state.items.has(id)));
  // once the page is drawn
  setTimeout(() => {
    if (then.focus) focusOn(then.focus);
    seen.list = then.list;
    keepScroll();
    $('thread').scrollTop = then.thread;
  });
}
