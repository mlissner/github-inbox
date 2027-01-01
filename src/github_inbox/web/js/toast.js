/** The message at the bottom that says what just happened, with a way back. */
import { $, h } from './dom.js';

const SHOWN_FOR = 5000; // UNDO_SECONDS in engine.py goes by this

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
    $('toast').append(
      h('button', { data: { tip: 'Undo', key: 'z' }, onclick: undoIt }, 'Undo'),
    );
  startTimer();
}

/** Changes the words of a message, if it is still there. @param {() => void} undo The one it came with. @param {string} text */
export function reword(undo, text) {
  if (undoLast === undo) $('toast').firstChild?.replaceWith(text);
}

/** Adds a sentence to a message, if it is still there. @param {() => void} undo The one it came with. @param {string} text */
export function addTo(undo, text) {
  if (undoLast === undo) $('toast').firstChild?.after(`. ${text}`);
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
