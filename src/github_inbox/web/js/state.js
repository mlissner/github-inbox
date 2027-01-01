/**
 * Everything the page knows. The rest of the page reads it, changes it through the
 * functions here or in actions.js, then calls redraw().
 *
 * @import {Box, Item, Kind, Mark, Reply, Sent, Status, Rules, Tab, Thread, Update, Way} from './types.js'
 */
import { judge } from './judge.js';
import { kindOf } from './kinds.js';
import { later, seenUntil, UNMARKED } from './marks.js';
import { afterReply } from './outcome.js';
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
  /** The ones that are on their way. @type {Map<string, Sent>} */
  sent: new Map(),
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
  /** @type {Kind} */
  kind: '',
  repo: '',
  query: '',
  openId: '',
  /** When the open thread was last read, before opening it marked it read. */
  readBefore: '',
  /** How the open thread was opened. @type {Way} */
  way: 'opened',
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
  const me = state.status.login;
  threads = [...state.items.values()]
    .map((raw) => {
      const own = state.marks.get(raw.id) ?? UNMARKED;
      const { item, mark } = withReply(raw, own, me, now);
      return judge(item, mark, state.rules, me, now);
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  byId = new Map(threads.map((thread) => [thread.item.id, thread]));
  return threads.some((thread) => thread.box !== old.get(thread.item.id)?.box);
}

/** A thread as it will be once GitHub has your reply. @param {Item} item @param {Mark} mark @param {string} me @param {string} now */
function withReply(item, mark, me, now) {
  const reply = state.replies.get(item.id);
  if (!reply || reply.stage === 'draft') {
    state.sent.delete(item.id);
    return { item, mark };
  }
  // one that this page didn't send, or that it sent before it was loaded again
  const sent = state.sent.get(item.id) ?? {
    at: later(now, seenUntil(item)),
    shown: true,
  };
  state.sent.set(item.id, sent);
  return sent.shown ? afterReply(item, mark, reply, me, sent.at) : { item, mark };
}

/** How many unread threads need you, in the whole inbox. */
export const needingYou = () =>
  threads.filter(({ box, tab, unread }) => box === 'inbox' && tab === 'needs' && unread)
    .length;

/** The threads the filter, the repository and the search leave. */
export function matching(kind = state.kind) {
  const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
  return threads.filter(({ item }) => {
    if (kind && kindOf(item) !== kind) return false;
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
export const listed = (kind = state.kind) =>
  matching(kind).filter(
    ({ box, tab }) =>
      box === state.view &&
      (box !== 'inbox' || state.tab === 'all' || tab === state.tab),
  );

/** How many more threads the list would have without the filter. */
export const hiddenByFilter = () => listed('').length - listed().length;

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
  const list = all || newReplies || touched.length > 0;
  if (list) rejudge();
  if (first) state.tab = firstTab();
  return {
    list: list || !state.items.size,
    details: all || newReplies || touched.includes(state.openId),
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

/** Where to start: the first section with something to show. @returns {Tab | 'all'} */
function firstTab() {
  /** @param {Tab} tab */
  const has = (tab) =>
    matching().some((thread) => thread.box === 'inbox' && thread.tab === tab);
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
