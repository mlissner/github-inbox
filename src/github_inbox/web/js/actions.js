/**
 * What you can do: move around, and change threads and rules.
 *
 * @import {Box, Mark, Rules, Tab} from './types.js'
 */
import { post } from './api.js';
import { saveMarks, saveRules } from './connection.js';
import { $ } from './dom.js';
import { repoKey } from './rules.js';
import { listed, PAGE_SIZE, redraw, rejudge, state, threadOf } from './state.js';
import { iso, when } from './time.js';
import { say } from './toast.js';
import { count } from './words.js';

/* ---------- moving around ---------- */

/** @param {{view?: Box | 'rules', repo?: string, tab?: Tab | 'all'}} to */
export function show({ view = 'inbox', repo = '', tab = state.tab }) {
  Object.assign(state, {
    view,
    repo,
    tab,
    openId: '',
    menuOpen: false,
    limit: PAGE_SIZE,
  });
  state.checked.clear();
  redraw();
  $('main').scrollTop = 0;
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

/** @param {string} id */
export function openThread(id) {
  const thread = threadOf(id);
  if (!thread) return;
  if (state.openId !== id) state.readBefore = thread.mark.r ?? '';
  state.openId = id;
  state.menuOpen = false;
  if (thread.unread) act('read', [id], { quiet: true });
  else redraw();
  // lets the server fetch newer details; it doesn't matter if this fails
  post('open', { id }).catch(() => {});
}

export function closeThread() {
  state.openId = '';
  redraw();
}

/* ---------- changing threads ---------- */

/** @typedef {'done' | 'read' | 'unread' | 'unsub' | 'resub' | 'wake' | 'back' | 'snooze'} Action */

/** @type {Record<Action, string>} */
const DID = {
  done: 'Marked done',
  read: 'Marked read',
  unread: 'Marked unread',
  unsub: 'Unsubscribed',
  resub: 'Subscribed again',
  wake: 'Back in the inbox',
  back: 'Moved to the inbox',
  snooze: 'Snoozed until ',
};

/**
 * What an action changes about a thread. judge.js gives these their meaning.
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

/**
 * Does something to threads, and offers to undo it.
 *
 * @param {Action} action
 * @param {string[]} ids
 * @param {{until?: string, quiet?: boolean}} [options]
 */
export function act(action, ids, { until = '', quiet = false } = {}) {
  const now = iso(Date.now());
  const order = listed().map((thread) => thread.item.i);
  /** @type {Record<string, Mark>} */
  const changes = {};
  /** @type {Record<string, Mark>} */
  const old = {};
  for (const id of ids) {
    const mark = state.marks.get(id) ?? {};
    changes[id] = changeFor(action, mark, now, until);
    old[id] = { d: '', r: '', s: '', sa: '', x: '', n: 0, ...mark };
  }
  change(changes);
  if (!quiet) {
    state.checked.clear();
    const what = DID[action] + (until && when(until));
    const undo = () => {
      change(old);
      redraw();
    };
    say(ids.length > 1 ? `${what}, ${count(ids.length, 'thread')}` : what, undo);
  }
  const leaves = action !== 'read' && action !== 'unread';
  if (leaves && ids.includes(state.openId)) openNext(order, ids);
  else redraw();
}

/** @param {Record<string, Mark>} changes */
function change(changes) {
  for (const [id, mark] of Object.entries(changes)) {
    state.marks.set(id, { ...state.marks.get(id), ...mark });
  }
  saveMarks(changes);
  rejudge();
}

/**
 * Goes on to the next thread in the list, or back to the list where only one fits.
 *
 * @param {string[]} order
 * @param {string[]} gone
 */
function openNext(order, gone) {
  const at = order.indexOf(state.openId);
  const left = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()];
  const next = left.find((id) => !gone.includes(id));
  if (next && !matchMedia('(max-width: 820px)').matches) openThread(next);
  else closeThread();
}

/* ---------- changing rules ---------- */

/**
 * @param {string} repo '' for the defaults.
 * @param {Record<string, string>} levels '' goes back to the default.
 */
export function setRules(repo, levels) {
  const { def, repos } = state.rules;
  if (repo) {
    const key = repoKey(repo);
    state.rules = { def, repos: { ...repos, [key]: { ...repos[key], ...levels } } };
    saveRules({ repos: { [key]: levels } });
  } else {
    state.rules = { def: { ...def, ...levels }, repos };
    saveRules({ def: levels });
  }
  rejudge();
  redraw();
}
