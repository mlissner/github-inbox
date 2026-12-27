/** The sidebar: folders, and the repositories in the inbox. */
import { show } from './actions.js';
import { $, h } from './dom.js';
import { icon } from './icons.js';
import { allThreads, state } from './state.js';
import { count, shortRepo } from './words.js';

/** @type {[view: typeof state.view, icon: import('./icons.js').IconName, label: string][]} */
const FOLDERS = [
  ['inbox', 'inbox', 'Inbox'],
  ['snoozed', 'clock', 'Snoozed'],
  ['done', 'check', 'Done'],
  ['unsub', 'mute', 'Unsubscribed'],
  ['filtered', 'filter', 'Hidden by rules'],
  ['rules', 'sliders', 'Rules'],
];
const COUNTED = ['snoozed', 'unsub', 'filtered'];

export function drawNav() {
  $('nav').replaceChildren(
    ...FOLDERS.map(folder),
    h('h2', {}, 'Repositories'),
    ...repositories().map(repository),
  );
}

/** @param {typeof FOLDERS[number]} folder */
function folder([view, picture, label]) {
  const current = state.view === view && !state.repo;
  return h(
    'button',
    {
      'aria-current': current && 'page',
      data: { focus: `nav:${view}` },
      onclick: () => show({ view }),
    },
    icon(picture),
    h('span', {}, label),
    h('small', {}, note(view)),
  );
}

/** @param {typeof state.view} view */
function note(view) {
  if (view === 'inbox') {
    const unread = allThreads().filter((thread) => thread.unread).length;
    return unread ? `${unread} unread` : '';
  }
  const inside = COUNTED.includes(view)
    ? allThreads().filter((thread) => thread.box === view).length
    : 0;
  return inside ? count(inside, 'thread') : '';
}

/** The repositories in the inbox, those with the most unread first. */
function repositories() {
  /** @type {Map<string, {name: string, all: number, unread: number}>} */
  const found = new Map();
  for (const { item, box, unread } of allThreads()) {
    if (box !== 'inbox') continue;
    const repo = found.get(item.repo) ?? { name: item.repo, all: 0, unread: 0 };
    repo.all++;
    if (unread) repo.unread++;
    found.set(item.repo, repo);
  }
  return [...found.values()].sort((a, b) => b.unread - a.unread || b.all - a.all);
}

/** @param {{name: string, unread: number}} repo */
function repository({ name, unread }) {
  const current = state.view === 'inbox' && state.repo === name;
  return h(
    'button',
    {
      'aria-current': current && 'page',
      title: name,
      data: { focus: `repo:${name}` },
      onclick: () => show({ repo: current ? '' : name, tab: 'all' }),
    },
    h('span', {}, shortRepo(name)),
    h('small', {}, unread ? `${unread} unread` : 'read'),
  );
}
