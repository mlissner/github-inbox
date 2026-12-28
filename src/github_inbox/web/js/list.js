/**
 * The middle of the page: sections, the bar for the whole list, and a row per thread.
 *
 * @import {Item, Tab, Thread} from './types.js'
 */
import { filter, openThread, show, showRules } from './actions.js';
import { actionButtons } from './buttons.js';
import { $, h, present } from './dom.js';
import { icon } from './icons.js';
import { KINDS, kindOf, NOUNS } from './kinds.js';
import { face } from './people.js';
import {
  allThreads,
  hiddenByFilter,
  listed,
  matching,
  PAGE_SIZE,
  redraw,
  state,
} from './state.js';
import { timeAgo } from './status.js';
import { day, when } from './time.js';
import { alsoHappened, count, kindWord, shortRepo } from './words.js';

/** @type {[tab: Tab | 'all', label: string, about: string][]} */
const TABS = [
  ['needs', 'Needs you', 'Mentions, reviews and assignments waiting on you'],
  ['yours', 'Your threads', 'Threads you opened, joined or are assigned to'],
  ['watching', 'Watching', 'Everything else in your repositories'],
  ['all', 'All', 'The whole inbox'],
];

/** @type {Record<string, string>} */
const ABOUT = {
  snoozed:
    'These come back at the time shown, or sooner if someone mentions you, assigns you or asks for your review.',
  done: 'Finished threads, and ones where you acted last. New activity brings them back.',
  unsub:
    'These stay quiet unless someone mentions you, assigns you or asks for your review.',
  filtered:
    'Your rules keep these out of the inbox. Open one to see why, or to loosen a rule.',
};

export function drawList() {
  if (!state.ready) return;
  const threads = listed();
  // a thread that left the list can't stay selected: a button would act on it unseen
  const here = new Set(threads.map((thread) => thread.item.id));
  for (const id of state.checked) if (!here.has(id)) state.checked.delete(id);

  $('top').replaceChildren(
    ...present([state.view === 'inbox' && tabs(), bar(threads)]),
  );
  if (!threads.length)
    return $('list').replaceChildren(...present([emptyMessage(), hiddenNote()]));
  const left = threads.length - state.limit;
  $('list').replaceChildren(
    ...present([
      h('ul', { class: 'rows' }, threads.slice(0, state.limit).map(row)),
      left > 0 && moreButton(left),
      hiddenNote(),
    ]),
  );
}

/* ---------- above the list ---------- */

function tabs() {
  const inbox = matching().filter((thread) => thread.box === 'inbox');
  return h(
    'div',
    { class: 'tabs', role: 'group', 'aria-label': 'Inbox sections' },
    TABS.map(([key, label, about]) => {
      const unread = inbox.filter(
        (thread) => thread.unread && (key === 'all' || thread.tab === key),
      ).length;
      return h(
        'button',
        {
          'aria-pressed': String(state.tab === key),
          title: about,
          data: { focus: `tab:${key}` },
          onclick: () => show({ tab: key, repo: state.repo }),
        },
        label,
        unread > 0 && h('small', {}, `${unread} unread`),
      );
    }),
  );
}

/** @param {Thread[]} threads */
function bar(threads) {
  const selected = [...state.checked];
  return h(
    'div',
    { class: state.view === 'inbox' && !selected.length ? 'bar oneline' : 'bar' },
    threads.length > 0 && selectAll(threads, selected.length),
    selected.length
      ? [
          h('strong', {}, `${selected.length} selected`),
          ...actionButtons(selected, 'list'),
        ]
      : h('span', { class: 'about' }, aboutList(threads.length)),
    !selected.length && [state.repo && ruleButton(), kindFilter()],
  );
}

/** @param {Thread[]} threads @param {number} selected */
function selectAll(threads, selected) {
  const box = h('input', {
    type: 'checkbox',
    'aria-label': 'Select all in this list',
    data: { focus: 'list:all' },
    onchange: () => {
      state.checked = new Set(
        box.checked ? threads.map((thread) => thread.item.id) : [],
      );
      redraw({ details: false });
    },
  });
  box.checked = selected === threads.length;
  box.indeterminate = selected > 0 && selected < threads.length;
  return box;
}

/** @param {number} length */
function aboutList(length) {
  if (state.view !== 'inbox') return ABOUT[state.view];
  const threads = count(length, ...NOUNS[state.kind]);
  return state.repo ? `${shortRepo(state.repo)}, ${threads}` : threads;
}

/** Pull requests, issues or everything. "Other" is there only when it has something. */
function kindFilter() {
  const threads = allThreads();
  if (!threads.length) return null;
  const others = threads.some(({ item }) => kindOf(item) === 'other');
  return h(
    'div',
    { class: 'seg kinds', role: 'group', 'aria-label': 'Types to show' },
    KINDS.filter(([kind]) => kind !== 'other' || others || state.kind === kind).map(
      ([kind, label, about]) =>
        h(
          'button',
          {
            'aria-pressed': String(state.kind === kind),
            title: about,
            data: { focus: `kind:${kind}` },
            onclick: () => filter(kind),
          },
          label,
        ),
    ),
  );
}

function ruleButton() {
  const { repo } = state;
  return h(
    'button',
    {
      class: 'btn',
      title: 'Rules for this repository', // the words are cut short in a narrow list
      'aria-label': 'Rules for this repository',
      data: { focus: 'list:rules' },
      onclick: () => showRules(repo),
    },
    icon('sliders'),
    h('span', { class: 'words' }, 'Rules', h('span', {}, ' for this repository')),
  );
}

/* ---------- the list ---------- */

/** @param {Item} item */
export function stateIcon(item) {
  const className = item.state && `s-${item.state.split(' ')[0]}`;
  if (item.kind === 'pull')
    return icon(item.state === 'merged' ? 'merged' : 'pull', className);
  if (item.events.some((event) => event.kind === 'security'))
    return icon('shield', className);
  if (item.kind === 'run') return icon('failed', className);
  return icon(item.kind === 'issue' ? 'issue' : 'inbox', className);
}

/** @param {Thread} thread */
function row(thread) {
  const { item, unread } = thread;
  const id = item.id;
  const open = state.openId === id;
  const box = h('input', {
    type: 'checkbox',
    'aria-label': `Select ${item.title}`,
    data: { focus: `row:${id}:select` },
    onchange: () => toggleChecked(id),
  });
  box.checked = state.checked.has(id);
  const also = alsoHappened(thread);
  const numbered = item.number !== null;
  return h(
    'li',
    {
      class: ['row', unread && 'new', open && 'sel'].filter(Boolean).join(' '),
      data: { id },
    },
    h('label', { class: 'ck' }, box),
    h(
      'button',
      {
        class: 'body',
        'aria-current': open && 'true',
        data: { focus: `row:${id}` },
        onclick: () => openThread(id),
      },
      h(
        'span',
        { class: 'ti' },
        stateIcon(item),
        h(
          'span',
          { class: 'sr' },
          `${unread ? 'Unread. ' : ''}${[item.state, kindWord(item)].join(' ').trim()}: `,
        ),
        h('b', {}, item.title),
        ' ',
        replyTag(id),
        h(
          'span',
          { class: 'where' },
          shortRepo(item.repo) + (numbered ? ` #${item.number}` : ''),
        ),
      ),
      ' ',
      why(thread),
      ' ',
      also.length > 0 && h('span', { class: 'also' }, `Also: ${also.join(', ')}`),
    ),
    h(
      'div',
      { class: 'end', title: 'Latest activity' },
      thread.box === 'snoozed'
        ? h('span', {}, `Back ${when(thread.mark.snoozed_until)}`)
        : timeAgo(thread.at),
    ),
    h('div', { class: 'acts' }, actionButtons([id], 'row')),
  );
}

/** Says that you have something unfinished there. @param {string} id */
function replyTag(id) {
  const reply = state.replies.get(id);
  if (!reply) return null;
  const sending = reply.stage !== 'draft';
  if (sending && state.sent.get(id)?.shown && !reply.next) return null;
  const words = sending && !reply.next ? 'Sending' : 'Draft';
  return [
    h('span', { class: 'draft' }, reply.problem ? 'Check your reply' : words),
    ' ',
  ];
}

/** Reasons that stand out while a thread is unread. */
const PRESSING = new Set([
  'mention',
  'review_requested',
  'assigned',
  'changes_requested',
]);

/** Who did what, and their words. @param {Thread} thread */
function why({ lead, at }) {
  const { event, kind, who, text, quote } = lead;
  // the row shows the time of the latest activity, so say when this was if it was earlier
  const earlier = event && day(event.at) !== day(at) ? ` on ${day(event.at)}` : '';
  const reason = h(
    'em',
    { class: PRESSING.has(kind ?? '') && 'hot' },
    h('strong', {}, who),
    ` ${text}${earlier}`,
  );
  return h(
    'span',
    { class: 'why' },
    face(who),
    h('span', { class: 'said' }, reason, quote && [': ', h('bdi', {}, quote)]),
  );
}

/** @param {string} id */
export function toggleChecked(id) {
  if (!state.checked.delete(id)) state.checked.add(id);
  redraw({ details: false });
}

/** @param {number} left */
function moreButton(left) {
  const onclick = () => {
    state.limit += PAGE_SIZE;
    redraw({ details: false });
  };
  return h(
    'button',
    { class: 'btn more', data: { focus: 'list:more' }, onclick },
    `Show more, ${left} left`,
  );
}

/** Below the list, so that nothing seems to be missing. */
function hiddenNote() {
  const hidden = hiddenByFilter();
  if (!hidden) return null;
  return h(
    'p',
    { class: 'hiding' },
    `The filter hides ${count(hidden, 'more thread')}. `,
    h(
      'button',
      { class: 'x', data: { focus: 'list:unfilter' }, onclick: () => filter('') },
      'Show all types',
    ),
  );
}

function emptyMessage() {
  const [title, text] = emptyWords();
  return h('p', { class: 'empty' }, h('b', {}, title), text);
}

function emptyWords() {
  if (!state.items.size) {
    const text = state.status.syncing
      ? 'Fetching them from GitHub.'
      : 'New ones show up here by themselves.';
    return ['No notifications yet', text];
  }
  if (hiddenByFilter()) {
    const [, many] = NOUNS[state.kind];
    return [state.query ? `No matching ${many}` : `No ${many} here`, ''];
  }
  if (state.query) return ['No matches', 'Try fewer words, or look in another folder.'];
  if (state.view === 'snoozed') {
    return [
      'Nothing snoozed',
      'Snooze a thread and it leaves the inbox until the time you pick.',
    ];
  }
  if (state.view !== 'inbox') return ['Nothing here', ''];
  if (state.tab === 'needs') {
    return [
      'Nothing is waiting on you',
      'Mentions, review requests and assignments will show up here.',
    ];
  }
  return ['All clear', 'New activity will show up here.'];
}
