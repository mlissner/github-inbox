/**
 * Everything the page knows. The rest of the page reads it, changes it through the
 * functions here or in actions.js, then calls redraw().
 *
 * @import {Box, Item, Mark, Reply, Status, Rules, Tab, Thread, Update} from './types.js'
 */
import { judge } from './judge.js';
import { UNMARKED } from './marks.js';
import { iso } from './time.js';

export const PAGE_SIZE = 100;

export const state = {
  // from the server
  /** @type {Status} */
  status: {
    login: '',
    synced_at: '',
    syncing: false,
    loading: 0,
    warning: '',
    notice: '',
    repos: [],
  },
  /** @type {Map<string, Item>} */
  items: new Map(),
  /** @type {Map<string, Mark>} */
  marks: new Map(),
  /** What you are writing or sending, by thread. @type {Map<string, Reply>} */
  replies: new Map(),
  /** @type {Rules} */
  rules: { defaults: {}, repos: {} },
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
      judge(
        item,
        state.marks.get(item.id) ?? UNMARKED,
        state.rules,
        state.status.login,
        now,
      ),
    )
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  byId = new Map(threads.map((thread) => [thread.item.id, thread]));
  return threads.some((thread) => thread.box !== old.get(thread.item.id)?.box);
}

/** The threads the repository and the search leave. */
export function matching() {
  const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
  return threads.filter(({ item }) => {
    if (state.repo && item.repo !== state.repo) return false;
    if (!words.length) return true;
    const text = searchable(item);
    return words.every((word) => text.includes(word));
  });
}

/** @param {Item} item */
function searchable(item) {
  const events = item.events.flatMap((event) => [
    event.actor,
    event.text,
    ...event.code_comments.flatMap((note) => [note.path, note.text]),
  ]);
  return [item.title, item.id, item.description, item.author, ...events]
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
 * Takes in the server's answer. A thread, rule or reply with a change still on its way to
 * the server keeps what is here, because the answer may be older than the change.
 *
 * @param {Update} update
 * @param {{marks: Set<string>, rules: boolean, reply: (id: string) => boolean}} unsent
 * @returns {{list: boolean, details: boolean}} Which parts of the page that changes.
 */
export function takeIn(update, unsent) {
  const first = !state.ready;
  if (update.full) {
    state.items = new Map();
    state.marks = new Map([...state.marks].filter(([id]) => unsent.marks.has(id)));
  }
  for (const item of update.threads) state.items.set(item.id, item);
  for (const id of update.removed) state.items.delete(id);
  for (const [id, mark] of Object.entries(update.states)) {
    if (!unsent.marks.has(id)) state.marks.set(id, mark);
  }
  const newRules =
    !unsent.rules && JSON.stringify(update.rules) !== JSON.stringify(state.rules);
  if (newRules) state.rules = update.rules;
  const newReplies = takeReplies(update.replies, unsent.reply);
  state.status = update.status;
  state.pictures = new Map(Object.entries(update.avatars));
  state.ready = true;
  state.trouble = '';

  const touched = [
    ...update.threads.map((item) => item.id),
    ...update.removed,
    ...Object.keys(update.states),
  ];
  const all = update.full || newRules;
  const list = all || touched.length > 0;
  if (list) rejudge();
  if (first) state.tab = firstTab();
  return {
    list: list || newReplies || !state.items.size,
    details: all || touched.includes(state.openId),
  };
}

/**
 * @param {Record<string, Reply>} replies
 * @param {(id: string) => boolean} keep Whether what is here is newer.
 * @returns {boolean} Whether anything changed.
 */
function takeReplies(replies, keep) {
  const kept = [...state.replies].filter(([id]) => keep(id));
  const taken = Object.entries(replies).filter(([id]) => !keep(id));
  const old = JSON.stringify([...state.replies].sort());
  state.replies = new Map([...taken, ...kept].sort());
  return JSON.stringify([...state.replies]) !== old;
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
