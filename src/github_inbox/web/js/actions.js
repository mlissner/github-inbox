/**
 * What you can do: move around, and change threads and rules.
 *
 * @import {Action} from './marks.js'
 * @import {Box, Kind, Mark, Rules, Tab, Way} from './types.js'
 */
import { post } from './api.js';
import { saveAction, saveRules, saveUndo } from './connection.js';
import { $, focusOn } from './dom.js';
import { saveKind } from './kinds.js';
import { markAfter, UNMARKED } from './marks.js';
import { isIn, nameOf, sectionAfter } from './sections.js';
import {
  listed,
  matching,
  PAGE_SIZE,
  redraw,
  rejudge,
  state,
  threadOf,
} from './state.js';
import { iso, when } from './time.js';
import { addTo, say } from './toast.js';
import { count } from './words.js';

/* ---------- moving around ---------- */

/** @param {{view?: Box | 'rules', repo?: string, tab?: Tab | 'all', kind?: Kind, openId?: string}} to */
export function show({
  view = 'inbox',
  repo = '',
  tab = state.tab,
  kind = state.kind,
  openId = '',
}) {
  Object.assign(state, {
    view,
    repo,
    tab,
    kind,
    openId,
    menuOpen: false,
    limit: PAGE_SIZE,
  });
  state.checked.clear();
  redraw();
  $('main').scrollTop = 0;
}

/** Shows one kind of thread, or all with '', in the list you are in. @param {Kind} kind */
export function filter(kind) {
  saveKind(kind);
  show({ view: state.view, repo: state.repo, kind });
}

/** @param {string} repo */
export function showRules(repo) {
  state.ruleRepo = repo;
  show({ view: 'rules' });
}

/** @param {string} query */
export function search(query) {
  state.query = query;
  const view = state.view === 'rules' ? 'inbox' : state.view;
  show({ view, repo: state.repo, tab: query ? 'all' : state.tab });
}

/** @param {string} id @param {Way} [way] */
export function openThread(id, way = 'opened') {
  const thread = threadOf(id);
  if (!thread) return;
  if (state.openId !== id) state.readBefore = thread.mark.read_until;
  Object.assign(state, { openId: id, way, menuOpen: false });
  showOpen(id);
}

/** Draws the open thread, now that you see it. @param {string} id */
function showOpen(id) {
  if (threadOf(id)?.unread) act('read', [id], { quiet: true });
  else redraw();
  // lets the server fetch newer details; it doesn't matter if this fails
  post('refresh', { id }).catch(() => {});
}

/**
 * Goes to a place in the history.
 *
 * @param {import('./places.js').Place} place
 * @param {string} [readBefore] When its thread was last read, as of your last visit.
 */
export function arrive(place, readBefore) {
  Object.assign(state, place, { menuOpen: false });
  const thread = threadOf(place.openId);
  if (!thread) return redraw(); // which closes a thread that is gone
  state.readBefore = readBefore ?? thread.mark.read_until;
  showOpen(place.openId);
}

export function closeThread() {
  state.openId = '';
  redraw();
}

/* ---------- finishing a section ---------- */

/**
 * Watches whether a change that you make finishes the section on the screen. Call it
 * before the change.
 *
 * @param {string[]} ids The threads that you change.
 * @returns {(undo: () => void, keepOpen?: boolean) => (() => void) | undefined} Call this
 *   after the change. If nothing is left in the section, it goes on to the next one and
 *   returns the way back, for Undo. `undo` is the one that the message came with.
 */
export function watchSection(ids) {
  const { view, tab, repo, query, openId } = state;
  /** @param {typeof tab} section Whether you are still there, and didn't go elsewhere. */
  const at = (section) =>
    state.view === 'inbox' &&
    state.tab === section &&
    state.repo === repo &&
    !state.query;
  const counts =
    view === 'inbox' &&
    tab !== 'all' &&
    !query && // no more matches doesn't mean that nothing is left
    listed().some((thread) => ids.includes(thread.item.id));

  return (undo, keepOpen = false) => {
    // what the filter hides is left, too
    if (!counts || !at(tab) || listed('').length) return undefined;
    const next = sectionAfter(tab, matching());
    const active = document.activeElement;
    const focus = active instanceof HTMLElement ? active : undefined;
    const inPane = $('pane').contains(active);
    // as within a section, where the next thread opens only if this one was open
    const opens = openId && !keepOpen && besideList();
    const first = opens ? matching().find((thread) => isIn(thread, next)) : undefined;
    // otherwise it would go to a row in the next section, and a key would act on that
    if (!first && !(keepOpen && inPane)) focus?.blur();
    show({ repo, tab: next, openId: keepOpen ? state.openId : '' });
    if (first) {
      openThread(first.item.id, 'next');
      if (inPane) focusOn(focus?.dataset.focus ?? 'details:title');
    } else if (!(keepOpen && inPane)) $('main').focus({ preventScroll: true });
    addTo(undo, `Now showing ${nameOf(next)}.`);
    return () => {
      if (!at(next)) return;
      // a thread that you opened yourself stays open
      const own = state.openId !== first?.item.id ? state.openId : '';
      show({ repo, tab, openId: own });
      if (!own && !keepOpen && openId) openThread(openId, 'step');
    };
  };
}

/* ---------- changing threads ---------- */

/** @type {Record<Action, string>} */
const DID = {
  done: 'Marked done',
  read: 'Marked read',
  unread: 'Marked unread',
  unsubscribe: 'Unsubscribed',
  subscribe: 'Subscribed again',
  return: 'Back in the inbox',
  snooze: 'Snoozed until ',
};

/**
 * Does something to threads, and offers to undo it. The page shows the outcome at once.
 *
 * @param {Action} action
 * @param {string[]} ids
 * @param {{until?: string, quiet?: boolean}} [options]
 */
export function act(action, ids, { until = '', quiet = false } = {}) {
  const now = iso(Date.now());
  const order = listed().map((thread) => thread.item.id);
  const moveOn = watchSection(ids);
  /** @type {(() => void) | undefined} */
  let moveBack;
  /** What was on screen: the server covers no more than that. @type {Record<string, string>} */
  const versions = {};
  /** @type {Map<string, Mark>} */
  const old = new Map();
  for (const id of ids) {
    const item = state.items.get(id);
    if (!item) continue;
    const mark = state.marks.get(id) ?? UNMARKED;
    versions[id] = item.version;
    old.set(id, mark);
    state.marks.set(id, markAfter(action, mark, item, now, until));
  }
  const acted = saveAction(action, versions, until);
  rejudge();
  const undo = () => {
    for (const [id, mark] of old) state.marks.set(id, mark);
    saveUndo([...old.keys()], acted);
    rejudge();
    moveBack?.();
    redraw();
  };
  if (!quiet) {
    state.checked.clear();
    const what = DID[action] + (until && when(until));
    say(ids.length > 1 ? `${what}, ${count(ids.length, 'thread')}` : what, undo);
  }
  const leaves = action !== 'read' && action !== 'unread';
  const opensNext = ids.includes(state.openId);
  if (leaves) moveBack = moveOn(undo, !opensNext);
  if (moveBack) return;
  if (leaves && opensNext) openNext(order, ids);
  else redraw();
}

/** Whether a thread opens beside the list, and doesn't cover it. */
const besideList = () => !matchMedia('(max-width: 820px)').matches;

/**
 * Goes on to the next thread in the list, or back to the list where only one fits.
 *
 * @param {string[]} order
 * @param {string[]} gone
 */
export function openNext(order, gone) {
  const at = order.indexOf(state.openId);
  const left = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()];
  const next = left.find((id) => !gone.includes(id));
  if (next && besideList()) openThread(next, 'next');
  else closeThread();
}

/* ---------- changing rules ---------- */

/**
 * @param {string} repo '' for the defaults.
 * @param {Record<string, string>} levels '' goes back to the default.
 */
export function setRules(repo, levels) {
  const { defaults, repos } = state.rules;
  if (repo) {
    const own = { ...repos[repo], ...levels };
    state.rules = { defaults, repos: { ...repos, [repo]: own } };
    saveRules({ repos: { [repo]: levels } });
  } else {
    state.rules = { defaults: { ...defaults, ...levels }, repos };
    saveRules({ defaults: levels });
  }
  rejudge();
  redraw();
}
