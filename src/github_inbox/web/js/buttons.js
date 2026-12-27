/**
 * The buttons that act on threads: in a row, above the list and above the details.
 *
 * @import {Action} from './actions.js'
 * @import {IconName} from './icons.js'
 */
import { act } from './actions.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { openSnooze } from './menus.js';
import { threadOf } from './state.js';

/** @typedef {[icon: IconName, label: string, action: Action | 'pick a time']} Button */

/** @type {Button} */
const DONE = ['check', 'Done', 'done'];
/** @type {Button} */
const SNOOZE = ['clock', 'Snooze', 'pick a time'];
/** @type {Button} */
const UNSUBSCRIBE = ['mute', 'Unsubscribe', 'unsub'];

/** For each folder, with the main one first. @type {Record<import('./types.js').Box, Button[]>} */
const BUTTONS = {
  inbox: [DONE, SNOOZE, UNSUBSCRIBE],
  snoozed: [
    ['undo', 'Bring back now', 'wake'],
    ['clock', 'Change time', 'pick a time'],
    DONE,
  ],
  done: [['undo', 'Move to inbox', 'back'], SNOOZE, UNSUBSCRIBE],
  unsub: [['undo', 'Subscribe again', 'resub']],
  filtered: [SNOOZE, UNSUBSCRIBE],
};

/**
 * @param {string[]} ids
 * @param {'row' | 'list' | 'details'} place
 */
export function actionButtons(ids, place) {
  const threads = ids.flatMap((id) => threadOf(id) ?? []);
  if (!threads.length) return [];
  const [{ box, item }] = threads;
  const buttons = [...BUTTONS[box]];
  if (box === 'inbox' && place !== 'details') {
    const unread = threads.some((thread) => thread.unread);
    buttons.push(
      unread ? ['mail', 'Mark read', 'read'] : ['mail', 'Mark unread', 'unread'],
    );
  }
  const inRow = place === 'row';
  return buttons.map(([picture, label, action], i) => {
    const main = i === 0 && box !== 'filtered';
    const pickTime = action === 'pick a time';
    /** @param {MouseEvent} event */
    const onclick = (event) => {
      if (pickTime) openSnooze(/** @type {HTMLElement} */ (event.currentTarget), ids);
      else act(action, ids);
    };
    const props = {
      class: inRow ? 'icon' : main ? 'btn main' : 'btn',
      title: inRow && label,
      'aria-label': inRow && `${label}: ${item.t}`,
      'aria-haspopup': pickTime && 'dialog',
      data: { focus: inRow ? `row:${item.i}:${picture}` : `${place}:${picture}` },
      onclick,
    };
    return h('button', props, icon(picture), !inRow && label);
  });
}
