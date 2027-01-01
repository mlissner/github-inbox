/**
 * Keeps the reactions to the texts of the open thread in step with GitHub. Nothing tells
 * the app when someone reacts, so this asks when you open a thread and when you come back
 * to the page. Your own show at once.
 *
 * @import {ReactionContent, Reactions} from './types.js'
 */
import { react, reactionsIn } from './api.js';
import { released } from './connection.js';
import { withMine } from './emoji.js';
import { redraw } from './state.js';
import { say } from './toast.js';

/** Coming back to the page asks again after this long. In ms. */
const OLD = 60e3;

/** Until GitHub has answered. @type {Readonly<Reactions>} */
const NONE = Object.freeze({ allowed: true, groups: [] });

/** What is known, by the node_id of a text. It stays, to show while asking again. @type {Map<string, Reactions>} */
const known = new Map();

/** The open thread, the texts that were asked about, and how that went. */
let open = { id: '', /** @type {Set<string>} */ texts: new Set(), failed: false };
let askedAt = 0;

/** Counts questions and changes, to tell which came first. */
let clock = 0;
/** When you last changed the reactions to a text. @type {Map<string, number>} */
const changed = new Map();
/** How many changes to a text are on their way. @type {Map<string, number>} */
const unsent = new Map();
/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/** @param {string} text Its node_id, as everywhere here. */
export const reactionsTo = (text) => known.get(text) ?? NONE;

/** Whether the reactions of a thread could not be loaded. @param {string} id */
export const reactionsFailed = (id) => open.id === id && open.failed;

/** Whether a reaction of yours is still on its way. */
export const reacting = () => unsent.size > 0;

/* ---------- from GitHub ---------- */

/**
 * Asks about the texts on the screen that it hasn't asked about yet.
 *
 * @param {string} id The open thread.
 * @param {string[]} texts
 * @param {boolean} opened Whether it was opened just now: then it asks about all of them.
 */
export function followReactions(id, texts, opened) {
  if (opened || open.id !== id) open = { id, texts: new Set(), failed: false };
  if (open.failed) return; // until you try again
  const fresh = texts.filter((text) => !open.texts.has(text));
  if (fresh.length) ask(fresh);
}

/** @param {string[]} texts */
async function ask(texts) {
  const mine = open;
  const started = ++clock;
  for (const text of texts) mine.texts.add(text);
  askedAt = Date.now();
  /** @type {Record<string, Reactions>} */
  let found = {};
  try {
    found = (await reactionsIn(mine.id, texts)).reactions;
  } catch (error) {
    console.error(error);
    mine.failed = true;
  }
  await released();
  let news = mine.failed;
  for (const [text, reactions] of Object.entries(found)) {
    // the answer may be from before a change of yours
    if (unsent.has(text) || (changed.get(text) ?? 0) > started) continue;
    news ||= !same(reactionsTo(text), reactions);
    known.set(text, reactions);
  }
  if (news && open === mine) redraw();
}

/** @param {Reactions} a @param {Reactions} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Asks again about everything in the open thread. */
function askAgain() {
  const texts = [...open.texts];
  open = { ...open, failed: false };
  if (texts.length) ask(texts);
}

export function retryReactions() {
  askAgain();
  redraw();
}

/** @param {() => string} openId The thread that is open now, or ''. */
export function setUpReactions(openId) {
  document.addEventListener('visibilitychange', () => {
    const old = Date.now() - askedAt > OLD;
    if (!document.hidden && old && open.id && open.id === openId()) askAgain();
  });
}

/* ---------- to GitHub ---------- */

/**
 * Adds your reaction, or takes it back.
 *
 * @param {string} id The thread.
 * @param {string} text
 * @param {ReactionContent} content
 */
export async function toggleReaction(id, text, content) {
  const old = reactionsTo(text);
  const on = !old.groups.some((group) => group.content === content && group.mine);
  known.set(text, withMine(old, content, on));
  changed.set(text, ++clock);
  unsent.set(text, (unsent.get(text) ?? 0) + 1);
  redraw();

  const answer = queue.then(() => react(id, text, content, on));
  queue = answer.catch(() => {});
  /** @type {Reactions | undefined} */
  let now;
  let refused = false;
  try {
    now = (await answer).reactions[text];
  } catch (error) {
    console.error(error);
    refused = true;
    now = withMine(reactionsTo(text), content, !on);
    const why = error instanceof Error ? error.message : '';
    say(`Your reaction wasn’t ${on ? 'added' : 'removed'}. ${why}`);
  }
  await released();
  changed.set(text, ++clock);
  const left = (unsent.get(text) ?? 0) - 1;
  if (left > 0) unsent.set(text, left);
  else unsent.delete(text);
  // while another change is on its way, its answer will have them all
  if (left > 0) return;
  if (!same(reactionsTo(text), now)) {
    known.set(text, now);
    redraw();
  }
  if (refused && open.id === id) ask([text]); // what is there may have changed
}
