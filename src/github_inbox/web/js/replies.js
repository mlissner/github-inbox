/**
 * What you write and send in a thread: comments, closing and reopening. The server keeps
 * each draft and does the sending (replies.py); this keeps the page in step with it, and
 * makes sure that nothing older takes the place of what you just typed.
 *
 * @import {Move, Replied, Reply, Update} from './types.js'
 */
import { inOrder, post, RequestError } from './api.js';
import { redraw, state } from './state.js';
import { say } from './toast.js';

const SAVE_AFTER = 500; // ms without typing
const RETRY_AFTER = 3000;

/** @type {Readonly<Reply>} */
const NOTHING = Object.freeze({ text: '', move: '', stage: 'draft', problem: '' });

/** Threads where the page is ahead of the server. @type {Set<string>} */
const unsaved = new Set();
/** The server's version of each reply that this page changed. @type {Map<string, number>} */
const savedAs = new Map();
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;

/** @param {string} id */
export const replyTo = (id) => state.replies.get(id) ?? NOTHING;

/** Whether the page's reply is newer than the one in an update. @param {string} id @param {Update} update */
export function keepsReply(id, update) {
  // after a restart, the server counts from somewhere else
  if (update.full) savedAs.delete(id);
  return unsaved.has(id) || update.version < (savedAs.get(id) ?? 0);
}

/** @param {string} id @param {Partial<Reply>} changes */
function change(id, changes) {
  const reply = { ...replyTo(id), ...changes };
  if (reply.text || reply.problem || reply.stage !== 'draft')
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
  // clearing the text is how you say that you have seen the problem
  change(id, text ? { text } : { text, problem: '' });
  unsaved.add(id);
  saveSoon(SAVE_AFTER);
}

/** @param {number} ms */
function saveSoon(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    for (const id of unsaved) {
      const { text, stage } = replyTo(id);
      if (stage === 'draft') saveDraft(id, text);
    }
  }, ms);
}

/** @param {string} id @param {string} text */
async function saveDraft(id, text) {
  try {
    /** @type {Replied} */
    const answer = await inOrder(() => post('draft', { id, text }));
    const now = replyTo(id);
    if (now.stage !== 'draft' || now.text !== text) return; // the next save is coming
    accept(id, answer);
    redraw({ details: false });
  } catch (error) {
    // the page says when the app has stopped, so only try again
    if (error instanceof RequestError && error.status === 400) unsaved.delete(id);
    else saveSoon(RETRY_AFTER);
  }
}

/** The page is closing: there is no time to wait for other changes. */
export function saveDraftsNow() {
  for (const id of unsaved) {
    const { text, stage } = replyTo(id);
    if (stage !== 'draft') continue;
    post('draft', { id, text }, { keepalive: true }).catch(() => {});
  }
}

/* ---------- sending ---------- */

/** @type {Record<Move, string>} */
const DOING = {
  '': 'Sending your comment',
  completed: 'Closing',
  not_planned: 'Closing',
  close: 'Closing',
  reopen: 'Reopening',
};

/** @param {Reply} reply */
export const doing = ({ text, move }) =>
  DOING[move] + (move && text.trim() ? ' with your comment' : '');

/** @param {string} id @param {Move} move */
export async function sendReply(id, move) {
  const { text, stage } = replyTo(id);
  if (stage !== 'draft' || !(text.trim() || move)) return;
  change(id, { move, stage: 'waiting', problem: '' });
  unsaved.add(id);
  redraw({ details: false });
  say(doing(replyTo(id)), () => takeBack(id));
  try {
    accept(id, await inOrder(() => post('reply', { id, text, move })));
  } catch (error) {
    console.error(error);
    const problem = 'GitHub inbox could not be reached, so nothing was sent.';
    change(id, { move: '', stage: 'draft', problem });
    // should the app have heard it after all, the answer to this will say so
    saveSoon(RETRY_AFTER);
  }
  redraw({ details: false });
}

/** @param {string} id */
export async function takeBack(id) {
  try {
    const answer = await inOrder(() => post('unsend', { id }));
    accept(id, answer);
    if (!answer.undone) say('Too late to undo: it is on GitHub, or on its way there.');
  } catch (error) {
    console.error(error);
    say('That could not be undone.');
  }
  redraw({ details: false });
}
