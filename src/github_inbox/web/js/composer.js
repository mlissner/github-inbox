/**
 * The box below the open thread, for commenting, closing and reopening.
 *
 * Unlike the rest of the page it is made once and then updated, because drawing it anew
 * would disturb your typing.
 *
 * @import {Item, Move} from './types.js'
 */
import { openNext, openThread, watchSection } from './actions.js';
import { $, focusOn, h } from './dom.js';
import { openCloseMenu } from './menus.js';
import {
  canStillMove,
  inBox,
  isSent,
  progressOf,
  replyTo,
  saveDraftsNow,
  sendReply,
  takeBack,
  write,
} from './replies.js';
import { listed, state, threadOf } from './state.js';
import { closeSuggestions, setUpSuggestions } from './suggestions.js';
import { kindWord } from './words.js';

const MAX_LENGTH = 65536; // what GitHub takes

const problem = h('p', { class: 'problem', role: 'status' });
const box = h('textarea', {
  rows: 2,
  maxlength: MAX_LENGTH,
  'aria-label': 'Your comment',
  placeholder: 'Write a comment. Markdown works.',
  data: { focus: 'reply:text', tip: 'Write a comment', key: 'r' },
});
const progress = h('span', { class: 'progress' });
const undo = h(
  'button',
  { type: 'button', class: 'btn', onclick: () => undoReply(state.openId) },
  'Undo',
);
const moveButton = h('button', {
  type: 'button',
  class: 'btn',
  data: { focus: 'reply:move' },
  onclick: move,
});
const sendButton = h(
  'button',
  { type: 'submit', class: 'btn main', data: { tip: 'Comment', key: 'Ctrl+Enter' } },
  'Comment',
);

/** The way back to a section that a reply finished, by thread. @type {Map<string, () => void>} */
const waysBack = new Map();

/** @param {string} id */
function goBack(id) {
  waysBack.get(id)?.();
  waysBack.delete(id);
}

/** @param {string} id */
const undoReply = (id) => takeBack(id, () => goBack(id));

/** @param {Move} how */
function send(how) {
  const id = state.openId;
  const ids = () => listed().map((thread) => thread.item.id);
  const order = ids();
  const closes = how !== '' && how !== 'reopen';
  const moveOn = watchSection([id]);
  if (!isSent(replyTo(id))) waysBack.delete(id); // from an earlier reply
  let left = false;
  const undone = () => {
    goBack(id);
    if (left && ids().includes(id)) openThread(id, 'step');
  };
  sendReply(id, how, undone, (undoIt) => {
    left = closes && order.includes(id) && !ids().includes(id);
    // a comment leaves the thread open, to go on reading
    const moveBack = moveOn(undoIt, !left);
    if (moveBack) waysBack.set(id, moveBack);
    else if (left) openNext(order, [id]);
  });
  if (left) {
    // not on the button, or the next press would close the next thread
    focusOn('details:title');
  }
  // the button is now disabled; from here, no key is a shortcut by accident
  else box.focus({ preventScroll: true });
}

/** @param {MouseEvent} event */
function move(event) {
  if (event.detail > 1) return; // a double-click must not close the next thread too
  const item = threadOf(state.openId)?.item;
  if (!item) return;
  if (!isOpen(item)) send('reopen');
  else if (item.kind === 'pull') send('close');
  else openCloseMenu('reply:move', send);
}

/** @param {Item} item */
const isOpen = ({ state }) => state === 'open' || state === 'draft';
/** @param {Item} item */
const canMove = (item) =>
  isOpen(item) || item.state === 'closed' || item.state === 'not planned';
/** @param {Item} item */
const takesReplies = ({ kind, number }) =>
  number !== null && (kind === 'issue' || kind === 'pull');

/** The thread whose reply was on its way when last drawn. */
let onItsWay = '';

export function drawReply() {
  const item = threadOf(state.openId)?.item;
  const shown = item !== undefined && takesReplies(item);
  $('reply').hidden = !shown;
  if (!shown) {
    onItsWay = '';
    return;
  }
  const reply = replyTo(item.id);
  const sent = isSent(reply);
  // for a moment the box holds what is being sent; then it is free for the next comment
  const busy = sent && !state.sent.get(item.id)?.shown;
  const text = busy ? reply.text : inBox(reply);
  const hasText = text.trim() !== '';
  if (box.value !== text) {
    box.value = text;
    closeSuggestions();
  }
  box.readOnly = busy;
  if (busy) closeSuggestions();
  // only when it changes, as a screen reader reads it out each time
  if (problem.textContent !== reply.problem) problem.textContent = reply.problem;
  progress.textContent = busy || reply.stage === 'waiting' ? progressOf(item.id) : '';
  undo.hidden = reply.stage !== 'waiting';
  sendButton.disabled = sent || !hasText;
  moveButton.hidden = !canMove(item);
  moveButton.disabled = busy || !canStillMove(reply);
  const verb = isOpen(item) ? 'Close' : 'Reopen';
  moveButton.textContent = `${verb} ${hasText ? 'with comment' : kindWord(item)}`;
  if (isOpen(item) && item.kind === 'issue')
    moveButton.setAttribute('aria-haspopup', 'dialog');
  else moveButton.removeAttribute('aria-haspopup');

  const back = !sent && (reply.text || reply.problem); // undone, or it failed
  if (onItsWay === item.id && !busy && !back) showLatest();
  onItsWay = busy ? item.id : '';
}

/** What you just posted. */
function showLatest() {
  const events = [...document.querySelectorAll('#thread > .ev')];
  events.at(-1)?.scrollIntoView({ block: 'nearest' });
}

/** Above the list: replies in other threads that need another look. */
export function drawUnsent() {
  const failed = [...state.replies].flatMap(([id, reply]) => {
    const thread = threadOf(id);
    return reply.problem && thread && id !== state.openId
      ? [{ item: thread.item, problem: reply.problem }]
      : [];
  });
  $('unsent').replaceChildren(
    ...failed.map(({ item, problem }) =>
      h(
        'p',
        {},
        h('b', {}, item.title),
        `: ${problem} `,
        h(
          'button',
          {
            class: 'x',
            data: { focus: `unsent:${item.id}` },
            onclick: () => openThread(item.id),
          },
          'Open it',
        ),
      ),
    ),
  );
}

export function setUpReply() {
  $('reply').append(
    problem,
    h('div', { class: 'write' }, setUpSuggestions(box), box),
    h('div', { class: 'row-end' }, progress, undo, moveButton, sendButton),
  );
  $('reply').addEventListener('submit', (event) => {
    event.preventDefault();
    send('');
  });
  box.addEventListener('input', () => {
    write(state.openId, box.value);
    drawReply();
  });
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (!event.repeat) send('');
  });
  addEventListener('pagehide', saveDraftsNow);
}
