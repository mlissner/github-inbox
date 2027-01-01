/** Keyboard shortcuts. Single keys, as in Gmail, so they stay out of the way while you type. */
import { act, closeThread, openThread } from './actions.js';
import { $, $as, elementOf, focusOn, h, named } from './dom.js';
import { toggleChecked } from './list.js';
import { openSnooze } from './menus.js';
import { closePopover, popoverOpen } from './popover.js';
import { listed, redraw, state, threadOf } from './state.js';
import { undoIt } from './toast.js';

/** @type {[keys: string, does: string][]} */
const HELP = [
  ['j / k', 'Next or previous'],
  ['Enter', 'Open details'],
  ['e', 'Done'],
  ['s', 'Snooze'],
  ['m', 'Unsubscribe'],
  ['u', 'Mark unread'],
  ['x', 'Select'],
  ['z', 'Undo'],
  ['r', 'Write a comment'],
  ['Ctrl or ⌘ + Enter', 'Send the comment'],
  ['o', 'Open on GitHub'],
  ['/', 'Search'],
  ['Esc', 'Close'],
  ['?', 'This list'],
];

/** The row with the focus. */
const focusedId = () => {
  /** @type {HTMLElement | null | undefined} */
  const row = document.activeElement?.closest('.row');
  return row?.dataset.id ?? '';
};
const currentId = () => state.openId || focusedId();

/** What a key acts on: the selected threads, else the one that is open or has the focus. */
function targets() {
  if (state.checked.size) return [...state.checked];
  return threadOf(currentId()) ? [currentId()] : [];
}

/** @type {Record<string, () => void>} */
const SHORTCUTS = {
  j: () => step(1),
  k: () => step(-1),
  e: () => onTargets('done'),
  m: () => onTargets('unsubscribe'),
  u: () => onTargets('unread'),
  s: snooze,
  x: () => {
    if (threadOf(currentId())) toggleChecked(currentId());
  },
  z: undoIt,
  o: () => named('details:github')?.click(),
  r: () => named('reply:text')?.focus(),
  '/': () => $('q').focus(),
  '?': () => $as('help', HTMLDialogElement).showModal(),
};

/** Shortcuts that act on threads, perhaps on others than the button beside the mouse. */
const ON_THREADS = ['e', 's', 'm', 'u', 'x'];

/**
 * The key that does the same as a control, or '' if there is none right now. In a row,
 * "e" is the key for Done only if it would finish that thread and not the open one.
 *
 * @param {HTMLElement} control
 */
export function keyFor(control) {
  const { key = '' } = control.dataset;
  if (!ON_THREADS.includes(key)) return key;
  /** @type {HTMLElement | null} */
  const row = control.closest('.row');
  const own = row ? row.dataset.id : $('thread').contains(control) && state.openId;
  if (!own) return key; // above the list, for the selected threads
  const ids = key === 'x' ? [currentId()] : targets();
  return ids.length === 1 && ids[0] === own ? key : '';
}

/** @param {'done' | 'unsubscribe' | 'unread'} action */
function onTargets(action) {
  const ids = targets();
  if (ids.length) act(action, ids);
}

function snooze() {
  const ids = targets();
  if (!ids.length) return;
  const place = state.checked.size
    ? 'list'
    : state.openId
      ? 'details'
      : `row:${ids[0]}`;
  openSnooze(`${place}:clock`, ids); // nothing opens in folders without that button
}

/** Opens the next or the previous thread. @param {1 | -1} by */
function step(by) {
  if (state.view === 'rules') return;
  const ids = listed().map((thread) => thread.item.id);
  const at = ids.indexOf(currentId());
  const id = ids[Math.max(0, Math.min(ids.length - 1, at + by))];
  if (!id) return;
  while (ids.indexOf(id) >= state.limit) state.limit *= 2;
  const inRow = Boolean(focusedId());
  openThread(id, 'step');
  document.querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' });
  if (inRow) focusOn(`row:${id}`);
}

function goBack() {
  if (popoverOpen()) return closePopover();
  // from the reply back to the thread, where the shortcuts work
  if ($('reply').contains(document.activeElement)) return focusOn('details:title');
  if (state.menuOpen) {
    state.menuOpen = false;
    redraw({ details: false });
    $('menu').focus();
  } else if (state.openId) {
    const id = state.openId;
    const inPane = $('pane').contains(document.activeElement);
    closeThread();
    if (inPane) focusOn(`row:${id}`);
  }
}

export function setUpKeyboard() {
  $('keys').append(
    ...HELP.flatMap(([keys, does]) => [
      h('dt', {}, h('kbd', {}, keys)),
      h('dd', {}, does),
    ]),
  );
  addEventListener('keydown', (event) => {
    const target = elementOf(event.target);
    if (target?.closest('dialog')) return;
    if (event.key === 'Escape') return goBack();
    const typing = target?.closest('input:not([type=checkbox]), select, textarea');
    if (typing || event.ctrlKey || event.metaKey || event.altKey || popoverOpen())
      return;
    // holding a key down may run through the list, but not mark all of it done
    if (event.repeat && !'jk'.includes(event.key)) return;
    if (!Object.hasOwn(SHORTCUTS, event.key)) return;
    event.preventDefault();
    SHORTCUTS[event.key]();
  });
}
