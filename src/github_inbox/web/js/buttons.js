/**
 * The buttons that act on threads: in a row, above the list and above the details.
 *
 * @import {Action} from './marks.js'
 * @import {IconName} from './icons.js'
 */
import { act } from './actions.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { openSnooze } from './menus.js';
import { threadOf } from './state.js';

/** @typedef {[icon: IconName, label: string, action: Action | 'pick a time']} Button */

/** The shortcuts in keyboard.js that do the same. @type {{[action in Button[2]]?: string}} */
const KEYS = { done: 'e', 'pick a time': 's', unsubscribe: 'm', unread: 'u' };

/** @type {Button} */
const DONE = ['check', 'Done', 'done'];
/** @type {Button} */
const SNOOZE = ['clock', 'Snooze', 'pick a time'];
/** @type {Button} */
const UNSUBSCRIBE = ['mute', 'Unsubscribe', 'unsubscribe'];

/** For each folder, with the main one first. @type {Record<import('./types.js').Box, Button[]>} */
const BUTTONS = {
  inbox: [DONE, SNOOZE, UNSUBSCRIBE],
  snoozed: [
    ['undo', 'Bring back now', 'return'],
    ['clock', 'Change time', 'pick a time'],
    DONE,
  ],
  done: [['undo', 'Move to inbox', 'return'], SNOOZE, UNSUBSCRIBE],
  unsub: [['undo', 'Subscribe again', 'subscribe']],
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
    const name = inRow ? `row:${item.id}:${picture}` : `${place}:${picture}`;
    const onclick = () => {
      if (pickTime) openSnooze(name, ids);
      else act(action, ids);
    };
    const props = {
      class: inRow ? 'icon' : main ? 'btn main' : 'btn',
      'aria-label': inRow && `${label}: ${item.title}`,
      'aria-haspopup': pickTime && 'dialog',
      data: { focus: name, tip: label, key: KEYS[action] ?? '' },
      onclick,
    };
    return h('button', props, icon(picture), !inRow && label);
  });
}
