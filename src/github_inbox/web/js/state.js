/**
 * Everything the page knows. The rest of the page reads it, changes it through the
 * functions here or in actions.js, then calls redraw().
 *
 * @import {Box, Item, Mark, Meta, Rules, Tab, Thread, Update} from './types.js'
 */
import { judge } from './judge.js';
import { iso } from './time.js';

export const PAGE_SIZE = 100;

export const state = {
  // from the server
  /** @type {Meta} */
  meta: { me: '', at: '', repos: [] },
  /** @type {Map<string, Item>} */
  items: new Map(),
  /** @type {Map<string, Mark>} */
  marks: new Map(),
  /** @type {Rules} */
  rules: { def: {}, repos: {} },
  /** @type {Map<string, string>} */
  pictures: new Map(),
  ready: false,

  // what is on the screen
  /** @type {Box | 'rules'} */
  view: 'inbox',
  /** @type {Tab | 'all'} */
  tab: 'needs',
  repo: '',
  query: '',
  openId: '',
  /** When the open thread was last read, before opening it marked it read. */
  readBefore: '',
  /** @type {Set<string>} */
  checked: new Set(),
  limit: PAGE_SIZE,
  /** The repository on the rules page, or '' for the defaults. */
  ruleRepo: '',
  menuOpen: false,
  /** A problem with reaching the app itself. */
  trouble: '',
};

/** Every thread, judged, newest first. @type {Thread[]} */
let threads = [];
/** @type {Map<string, Thread>} */
let byId = new Map();

export const allThreads = () => threads;
/** @param {string} id */
export const threadOf = (id) => byId.get(id);

/**
 * Works out again where every thread belongs. Needed after a change to items, marks or
 * rules, and as time passes, because snoozes end.
 *
 * @returns {boolean} Whether any thread moved.
 */
export function rejudge(now = iso(Date.now())) {
  const old = byId;
  threads = [...state.items.values()]
    .map((item) =>
      judge(item, state.marks.get(item.i), state.rules, state.meta.me, now),
    )
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  byId = new Map(threads.map((thread) => [thread.item.i, thread]));
  return threads.some((thread) => thread.box !== old.get(thread.item.i)?.box);
}

/** The threads the repository and the search leave. */
export function matching() {
  const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
  return threads.filter(({ item }) => {
    if (state.repo && item.r !== state.repo) return false;
    if (!words.length) return true;
    const text = searchable(item);
    return words.every((word) => text.includes(word));
  });
}

/** @param {Item} item */
function searchable(item) {
  const events = item.ev.flatMap((event) => [
    event.w,
    event.x,
    ...(event.il ?? []).flatMap((note) => [note.p, note.x]),
  ]);
  return [item.t, `${item.r}#${item.n}`, item.b, item.a, ...events]
    .join(' ')
    .toLowerCase();
}

/** The threads in the list on the screen, in order. */
export const listed = () =>
  matching().filter(
    ({ box, tab }) =>
      box === state.view &&
      (box !== 'inbox' || state.tab === 'all' || tab === state.tab),
  );

/**
 * Takes in the server's answer. A thread or rule with a change still on its way to the
 * server keeps what is here, because the answer may be older than the change.
 *
 * @param {Update} update
 * @param {{marks: Set<string>, rules: boolean}} unsent
 * @returns {{list: boolean, details: boolean}} Which parts of the page that changes.
 */
export function takeIn(update, unsent) {
  const first = !state.ready;
  if (update.full) {
    state.items = new Map();
    state.marks = new Map([...state.marks].filter(([id]) => unsent.marks.has(id)));
  }
  for (const item of update.items) state.items.set(item.i, item);
  for (const id of update.gone) state.items.delete(id);
  for (const [id, mark] of Object.entries(update.threads)) {
    if (!unsent.marks.has(id)) state.marks.set(id, mark);
  }
  const newRules =
    !unsent.rules && JSON.stringify(update.rules) !== JSON.stringify(state.rules);
  if (newRules) state.rules = update.rules;
  state.meta = update.meta;
  state.pictures = new Map(Object.entries(update.pics));
  state.ready = true;
  state.trouble = '';

  const touched = [
    ...update.items.map((item) => item.i),
    ...update.gone,
    ...Object.keys(update.threads),
  ];
  const all = update.full || newRules;
  const list = all || touched.length > 0;
  if (list) rejudge();
  if (first) state.tab = firstTab();
  return {
    list: list || !state.items.size,
    details: all || touched.includes(state.openId),
  };
}

/** Where to start: the first section with something in it. @returns {Tab | 'all'} */
function firstTab() {
  /** @param {Tab} tab */
  const has = (tab) =>
    threads.some((thread) => thread.box === 'inbox' && thread.tab === tab);
  if (has('needs')) return 'needs';
  return has('yours') ? 'yours' : 'all';
}

/* ---------- drawing ---------- */

/** @typedef {{details?: boolean}} RedrawOptions details: false leaves the open thread as it is. */

/** @type {(options?: RedrawOptions) => void} */
let draw = () => {};

/** main.js says how to draw, so that the parts of the page don't need to know each other. */
/** @param {typeof draw} fn */
export const drawWith = (fn) => {
  draw = fn;
};

/** Draws the page again from the state. @param {RedrawOptions} [options] */
export const redraw = (options) => draw(options);
