/** The message at the bottom that says what just happened, with a way back. */
import { $, h } from './dom.js';

const SHOWN_FOR = 7000;

/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
/** @type {(() => void) | undefined} */
let undoLast;

/** @param {string} text @param {() => void} [undo] */
export function say(text, undo) {
  undoLast = undo;
  // role=status is on the box, which is always there, so that screen readers notice
  $('toast').replaceChildren(text);
  if (undo)
    $('toast').append(h('button', { title: 'Undo (z)', onclick: undoIt }, 'Undo'));
  startTimer();
}

export function undoIt() {
  const undo = undoLast;
  clear();
  undo?.();
}

function clear() {
  undoLast = undefined;
  $('toast').replaceChildren();
}

function startTimer() {
  clearTimeout(timer);
  timer = setTimeout(clear, SHOWN_FOR);
}

/** The message stays while someone is on their way to Undo. */
export function setUpToast() {
  for (const type of ['pointerenter', 'focusin']) {
    $('toast').addEventListener(type, () => clearTimeout(timer));
  }
  for (const type of ['pointerleave', 'focusout'])
    $('toast').addEventListener(type, startTimer);
}
