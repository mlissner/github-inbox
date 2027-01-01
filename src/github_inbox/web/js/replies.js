/**
 * What you write and send in a thread: comments, closing and reopening. The server keeps
 * each draft and does the sending (replies.py); this keeps the page in step with it, and
 * makes sure that nothing older takes the place of what you just typed.
 *
 * @import {Move, Replied, Reply, Update} from './types.js'
 */
import { inOrder, post, RequestError } from './api.js';
import { later, seenUntil } from './marks.js';
import { redraw, rejudge, state } from './state.js';
import { iso } from './time.js';
import { reword, say } from './toast.js';

const SAVE_AFTER = 500; // ms without typing
const RETRY_AFTER = 3000;
const SHOW_AFTER = 1000; // ms until a reply shows as done
const KEEPALIVE = 15000; // characters that surely fit in a request that outlives the page

/** @type {Readonly<Reply>} */
const NOTHING = Object.freeze({
  text: '',
  next: '',
  move: '',
  stage: 'draft',
  problem: '',
});

/** Threads where the page is ahead of the server. @type {Set<string>} */
const unsaved = new Set();
/** The server's version of each reply that this page changed. @type {Map<string, number>} */
const savedAs = new Map();
/**
 * Replies that wait until earlier changes have reached the server, and how to send each
 * without waiting. `all`: it is the whole reply, and not a closing that joins a comment.
 *
 * @type {Map<string, {deliver: () => Promise<Replied>, all: boolean}>}
 */
const queued = new Map();
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;

/** @param {string} id */
export const replyTo = (id) => state.replies.get(id) ?? NOTHING;

/** Whether a reply is on its way. @param {Reply} reply */
export const isSent = ({ stage }) => stage !== 'draft';

/**
 * What the box holds. If a reply comes back, that is its text, and below it what you wrote
 * after sending it.
 *
 * @param {Reply} reply
 */
export const inBox = (reply) =>
  isSent(reply)
    ? reply.next
    : [reply.text, reply.next].filter((text) => text.trim()).join('\n\n') || reply.text;

function refresh() {
  rejudge();
  redraw();
}

/** Whether the page's reply is newer than the one in an update. @param {string} id @param {Update} update */
export function keepsReply(id, update) {
  // after a restart, the server counts from somewhere else
  if (update.full) savedAs.delete(id);
  return unsaved.has(id) || update.version < (savedAs.get(id) ?? 0);
}

/** @param {string} id @param {Partial<Reply>} changes */
function change(id, changes) {
  const reply = { ...replyTo(id), ...changes };
  if (reply.text || reply.next || reply.problem || isSent(reply))
    state.replies.set(id, reply);
  else state.replies.delete(id);
}

/** @param {string} id @param {Replied} answer */
function accept(id, { version, reply }) {
  unsaved.delete(id);
  savedAs.set(id, version);
  if (reply) state.replies.set(id, reply);
  else state.replies.delete(id);
}

/* ---------- drafts ---------- */

/** @param {string} id @param {string} text */
export function write(id, text) {
  if (isSent(replyTo(id))) change(id, { next: text });
  // clearing the text is how you say that you have seen the problem
  else change(id, text ? { text, next: '' } : { text, next: '', problem: '' });
  unsaved.add(id);
  saveSoon(SAVE_AFTER);
}

/** @param {number} ms */
function saveSoon(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    for (const id of unsaved) saveDraft(id);
  }, ms);
}

/** What to save. @param {string} id */
function draftOf(id) {
  const reply = replyTo(id);
  const next = isSent(reply) || Boolean(reply.next);
  return { id, text: next ? reply.next : reply.text, next };
}

/** @param {string} id */
async function saveDraft(id) {
  const draft = draftOf(id);
  try {
    /** @type {Replied} */
    const answer = await inOrder(() => post('draft', draft));
    const now = draftOf(id);
    // the next save is coming
    if (now.text !== draft.text || now.next !== draft.next) return;
    const before = replyTo(id).stage;
    accept(id, answer);
    if (replyTo(id).stage === before) redraw({ details: false });
    else refresh();
  } catch (error) {
    // the page says when the app has stopped, so only try again
    if (error instanceof RequestError && error.status === 400) unsaved.delete(id);
    else saveSoon(RETRY_AFTER);
  }
}

/** The page is closing: there is no time to wait for other changes. */
export function saveNow() {
  for (const { deliver } of [...queued.values()]) deliver().catch(() => {});
  for (const id of unsaved)
    post('draft', draftOf(id), { keepalive: true }).catch(() => {});
}

/* ---------- sending ---------- */

/** While it is on its way, and once it shows as done. @type {Record<Move, [string, string]>} */
const WORDS = {
  '': ['Sending your comment', 'Commented'],
  completed: ['Closing', 'Closed'],
  not_planned: ['Closing', 'Closed as not planned'],
  close: ['Closing', 'Closed'],
  reopen: ['Reopening', 'Reopened'],
};

/** @param {string} id */
export function progressOf(id) {
  const { text, move } = replyTo(id);
  const words = WORDS[move][state.sent.get(id)?.shown ? 1 : 0];
  return words + (move && text.trim() ? ' with your comment' : '');
}

/** Whether you can close or reopen: at once, or together with a comment just sent. @param {Reply} reply */
export const canStillMove = (reply) =>
  !isSent(reply) || (reply.stage === 'waiting' && !reply.move && !reply.next.trim());

/**
 * Sends what is in the box. A closed thread leaves the list at once. Anything else shows
 * after a second, although GitHub gets it only when the time to undo is over.
 *
 * @param {string} id
 * @param {Move} move
 * @param {() => void} onUndone
 * @param {(undo: () => void) => void} onShown Runs when the page shows it as done. `undo` is
 *   the one that the message came with.
 */
export async function sendReply(id, move, onUndone, onShown) {
  const item = state.items.get(id);
  const old = replyTo(id);
  const joins = isSent(old);
  const text = joins ? '' : inBox(old);
  const along = joins && queued.has(id); // the comment hasn't left yet and takes this along
  if (!item || !(text.trim() || move) || (joins && !(move && canStillMove(old))))
    return;
  const closes = move !== '' && move !== 'reopen';
  const at = later(iso(Date.now()), seenUntil(item));
  /** @type {import('./types.js').Sent} */
  const sent = state.sent.get(id) ?? { at, shown: false };
  state.sent.set(id, sent);
  if (joins) change(id, { move });
  else change(id, { text, next: '', move, stage: 'waiting', problem: '' });
  unsaved.add(id);

  const undo = () => takeBack(id, onUndone);
  say(progressOf(id), undo);
  sent.shown ||= closes;
  refresh();
  if (sent.shown) onShown(undo);
  setTimeout(() => {
    if (state.sent.get(id) !== sent) return; // undone, or it failed
    const before = sent.shown;
    sent.shown = true;
    reword(undo, progressOf(id));
    refresh();
    if (!before) onShown(undo);
  }, SHOW_AFTER);

  if (along) return;
  /** @type {Promise<Replied> | undefined} */
  let answered;
  // once only, even if the page was closing and then came back
  const deliver = () => {
    if (queued.get(id) === entry) queued.delete(id);
    const keepalive = text.length < KEEPALIVE;
    answered ??= post('reply', { id, text, move: replyTo(id).move }, { keepalive });
    return answered;
  };
  const entry = { deliver, all: !joins };
  queued.set(id, entry);
  try {
    const answer = await inOrder(async () =>
      answered || queued.get(id) === entry ? deliver() : null,
    );
    if (!answer) return; // undone before it left
    const { next } = replyTo(id);
    accept(id, answer);
    if (next !== replyTo(id).next) write(id, next); // typed in the meantime
  } catch (error) {
    console.error(error);
    const problem = 'GitHub inbox could not be reached, so nothing was sent.';
    if (joins) {
      change(id, { move: '' }); // the comment had already reached the app
      say(problem);
    } else backToDraft(id, problem);
    // should the app have heard it after all, the answer to this will say so
    saveSoon(RETRY_AFTER);
  }
  refresh();
}

/** @param {string} id @param {string} [problem] */
function backToDraft(id, problem = '') {
  /** @type {Partial<Reply>} */
  const back = { move: '', stage: 'draft' };
  const text = inBox({ ...replyTo(id), ...back });
  change(id, { ...back, text, next: '', problem });
}

/** @param {string} id @param {() => void} [onUndone] */
export async function takeBack(id, onUndone) {
  if (queued.get(id)?.all) {
    queued.delete(id); // so it never leaves
    backToDraft(id);
    saveSoon(SAVE_AFTER);
    refresh();
    onUndone?.();
    return;
  }
  try {
    /** @type {Replied & {undone: boolean}} */
    const answer = await inOrder(() => post('unsend', { id }));
    const { next } = replyTo(id);
    accept(id, answer);
    if (next !== replyTo(id).next) {
      change(id, { next });
      unsaved.add(id);
      saveSoon(SAVE_AFTER);
    }
    refresh();
    if (answer.undone) onUndone?.();
    else say('Too late to undo: it is on GitHub, or on its way there.');
  } catch (error) {
    console.error(error);
    say('That could not be undone.');
  }
}

/** After a reload, the way back from a reply that is still waiting. */
export function offerUndo() {
  for (const [id, { stage }] of state.replies)
    if (stage === 'waiting') say(progressOf(id), () => takeBack(id));
}
