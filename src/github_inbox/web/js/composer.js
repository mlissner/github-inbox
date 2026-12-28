/**
 * The box below the open thread, for commenting, closing and reopening.
 *
 * Unlike the rest of the page it is made once and then updated, because drawing it anew
 * would disturb your typing.
 *
 * @import {Item, Move} from './types.js'
 */
import { openThread } from './actions.js';
import { $, h } from './dom.js';
import { openCloseMenu } from './menus.js';
import {
  doing,
  replyTo,
  saveDraftsNow,
  sendReply,
  takeBack,
  write,
} from './replies.js';
import { state, threadOf } from './state.js';
import { closeSuggestions, setUpSuggestions } from './suggestions.js';
import { kindWord } from './words.js';

const MAX_LENGTH = 65536; // what GitHub takes

const problem = h('p', { class: 'problem', role: 'status' });
const box = h('textarea', {
  rows: 2,
  maxlength: MAX_LENGTH,
  'aria-label': 'Your comment',
  placeholder: 'Write a comment. Markdown works.',
  data: { focus: 'reply:text' },
});
const progress = h('span', { class: 'progress' });
const undo = h(
  'button',
  { type: 'button', class: 'btn', onclick: () => takeBack(state.openId) },
  'Undo',
);
const moveButton = h('button', {
  type: 'button',
  class: 'btn',
  data: { focus: 'reply:move' },
  onclick: move,
});
const sendButton = h('button', { type: 'submit', class: 'btn main' }, 'Comment');

/** @param {Move} how */
function send(how) {
  sendReply(state.openId, how);
  // the button is now disabled; from here, no key is a shortcut by accident
  box.focus({ preventScroll: true });
}

function move() {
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
  const busy = reply.stage !== 'draft';
  const hasText = reply.text.trim() !== '';
  if (box.value !== reply.text) {
    box.value = reply.text;
    closeSuggestions();
  }
  box.readOnly = busy;
  if (busy) closeSuggestions();
  // only when it changes, as a screen reader reads it out each time
  if (problem.textContent !== reply.problem) problem.textContent = reply.problem;
  progress.textContent = busy ? doing(reply) : '';
  undo.hidden = reply.stage !== 'waiting';
  sendButton.disabled = busy || !hasText;
  moveButton.hidden = !canMove(item);
  moveButton.disabled = busy;
  const verb = isOpen(item) ? 'Close' : 'Reopen';
  moveButton.textContent = `${verb} ${hasText ? 'with comment' : kindWord(item)}`;
  if (isOpen(item) && item.kind === 'issue')
    moveButton.setAttribute('aria-haspopup', 'dialog');
  else moveButton.removeAttribute('aria-haspopup');

  if (onItsWay === item.id && !busy && !reply.text && !reply.problem) showLatest();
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
    return reply.problem && thread && id !== state.openId ? [thread.item] : [];
  });
  $('unsent').replaceChildren(
    ...failed.map((item) =>
      h(
        'p',
        {},
        `Your reply to “${item.title}” ran into a problem. `,
        h(
          'button',
          {
            class: 'x',
            data: { focus: `unsent:${item.id}` },
            onclick: () => openThread(item.id),
          },
          'See what happened',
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
