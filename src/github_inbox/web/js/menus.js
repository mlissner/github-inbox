/**
 * The small menus: when to snooze until, and how far a rule reaches.
 *
 * @import {Item, ThreadEvent} from './types.js'
 */
import { act, setRules } from './actions.js';
import { h } from './dom.js';
import { closePopover, openPopover } from './popover.js';
import { kindOf, kindsOf, levelFor, levelsOf } from './rules.js';
import { state } from './state.js';
import { iso, snoozeTimes, when } from './time.js';
import { say } from './toast.js';
import { shortRepo } from './words.js';

/** @param {string} opener The button's data-focus name. @param {string[]} ids */
export function openSnooze(opener, ids) {
  /** @param {Date} until */
  const snooze = (until) => {
    closePopover();
    act('snooze', ids, { until: iso(until) });
  };
  const input = h('input', {
    type: 'datetime-local',
    'aria-label': 'Snooze until',
    required: true,
  });
  /** @param {SubmitEvent} event */
  const onsubmit = (event) => {
    event.preventDefault();
    const until = new Date(input.value);
    if (until > new Date()) snooze(until);
    else say('Pick a time in the future.');
  };
  openPopover(
    opener,
    'Snooze until',
    h('h3', {}, 'Snooze until'),
    snoozeTimes().map(([label, until]) =>
      h(
        'button',
        { class: 'opt', onclick: () => snooze(until) },
        label,
        h('small', {}, when(until)),
      ),
    ),
    h('form', { onsubmit }, input, h('button', { class: 'btn' }, 'Set')),
  );
}

/**
 * Why an issue is closed.
 *
 * @param {string} opener The button's data-focus name.
 * @param {(move: 'completed' | 'not_planned') => void} close
 */
export function openCloseMenu(opener, close) {
  /** @param {'completed' | 'not_planned'} move @param {string} label @param {string} about */
  const option = (move, label, about) => {
    const onclick = () => {
      closePopover();
      close(move);
    };
    return h('button', { class: 'opt', onclick }, label, h('small', {}, about));
  };
  openPopover(
    opener,
    'Close the issue',
    h('h3', {}, 'Close the issue'),
    option('completed', 'As completed', 'Done, fixed or answered'),
    option('not_planned', 'As not planned', 'Won’t be worked on'),
  );
}

/**
 * The rules that an event falls under, to change on the spot.
 *
 * @param {string} opener The button's data-focus name.
 * @param {Item} item
 * @param {ThreadEvent} event
 */
export function openRuleMenu(opener, item, event) {
  const repo = shortRepo(item.repo);
  const kinds = [...kindsOf(event), ...(event.bot ? ['bots'] : [])];
  openPopover(
    opener,
    `Rules in ${repo}`,
    kinds.flatMap((key) => {
      const kind = kindOf(key);
      const current = levelFor(state.rules, item.repo, key);
      /** @param {string} level @param {string} label */
      const choose = (level, label) => {
        closePopover();
        setRules(item.repo, { [key]: level });
        const undo = () => setRules(item.repo, { [key]: current });
        say(`${kind.name} in ${repo}: ${label.toLowerCase()}`, undo);
      };
      return [
        h('h3', {}, `${kind.name} in ${repo}`),
        ...levelsOf(kind).map(([level, label]) =>
          h(
            'button',
            {
              class: 'opt',
              'aria-pressed': String(level === current),
              onclick: () => choose(level, label),
            },
            label,
          ),
        ),
      ];
    }),
  );
}
