/**
 * The open thread: what it is, why it is here, and what people said.
 *
 * @import {Item, Thread, ThreadEvent} from './types.js'
 */
import { closeThread, showRules } from './actions.js';
import { actionButtons } from './buttons.js';
import { $, h, link, present, webAddress } from './dom.js';
import { icon } from './icons.js';
import { stateIcon } from './list.js';
import { markdown } from './markdown.js';
import { openRuleMenu } from './menus.js';
import { face } from './people.js';
import { botsReach, DIRECT, KIND, kindsOf, levelFor } from './rules.js';
import { state, threadOf } from './state.js';
import { timeAgo } from './status.js';
import { day, when } from './time.js';
import { CONNECTION, count, deed, kindWord, ownDeed, shortRepo } from './words.js';

export function drawDetails() {
  const pane = $('pane');
  const thread = threadOf(state.openId);
  if (!thread) {
    state.openId = '';
    pane.hidden = true;
    pane.dataset.id = '';
    pane.replaceChildren();
    return;
  }
  const { item } = thread;
  const same = pane.dataset.id === item.i;
  const unfolded = same ? foldState(pane) : new Map();
  const scroll = same ? pane.scrollTop : 0;
  pane.dataset.id = item.i;
  pane.replaceChildren(
    ...present([toolbar(item), heading(item), reason(thread), ...activity(thread)]),
  );
  for (const fold of pane.querySelectorAll('details')) {
    fold.open = unfolded.get(fold.dataset.fold) ?? fold.open;
  }
  pane.hidden = false;
  pane.scrollTop = scroll;
}

/** Which parts are folded open, to keep them so when the thread is drawn again. @param {HTMLElement} pane */
const foldState = (pane) =>
  new Map(
    [...pane.querySelectorAll('details')].map((fold) => [fold.dataset.fold, fold.open]),
  );

/** @param {string} who */
const orYou = (who) => (who === state.meta.me ? 'you' : who);

/* ---------- the top ---------- */

/** @param {Item} item */
function toolbar(item) {
  const url = webAddress(item.url);
  return h(
    'div',
    { class: 'pbar' },
    actionButtons([item.i], 'details'),
    url &&
      link(
        url,
        { class: 'btn', data: { focus: 'details:github' } },
        icon('external'),
        'Open on GitHub',
      ),
    h(
      'button',
      {
        class: 'icon',
        'aria-label': 'Close details',
        title: 'Close',
        data: { focus: 'details:close' },
        onclick: closeThread,
      },
      icon('close'),
    ),
  );
}

/** @param {Item} item */
function heading(item) {
  return h(
    'div',
    { class: 'ph' },
    h(
      'p',
      { class: 'sub' },
      `${item.r}, ${kindWord(item)}${item.n ? ` #${item.n}` : ''}`,
    ),
    h(
      'h2',
      { tabindex: -1, data: { focus: 'details:title' } },
      link(item.url, {}, h('bdi', {}, item.t)),
    ),
    h('p', { class: 'sub' }, facts(item)),
  );
}

/** @type {Record<string, string>} */
const STATES = {
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
  'not planned': 'Closed as not planned',
  failed: 'Failed',
};

/** @param {Item} item */
function facts(item) {
  const facts = [];
  /** @param {string} text @param {Record<string, any>} [props] */
  const add = (text, props) => facts.push(h('span', props, text));

  if (item.st) {
    const words =
      STATES[item.st] ?? `${item.st[0].toUpperCase()}${item.st.slice(1)} severity`;
    const className = `state s-${item.st.split(' ')[0]}`;
    facts.push(h('span', { class: className }, stateIcon(item), h('b', {}, words)));
  }
  if (item.k === 'pr' || item.k === 'issue') {
    add(`Opened by ${orYou(item.a)} on ${day(item.c)}`, { title: when(item.c) });
  }
  if (item.files != null) {
    add(
      `${count(item.files, 'file')}, ${item.add} added and ${item.rem} removed lines`,
    );
  }
  if (item.ci) {
    const { s: result, f: failed } = item.ci;
    if (result === 'failing') {
      const names = failed.slice(0, 3).join(', ');
      add(`Checks failing: ${names}`, { class: 's-failed', title: failed.join(', ') });
    } else {
      add(`Checks ${result}`, { class: result === 'passing' ? 's-open' : 's-medium' });
    }
  }
  if (item.conf) add('Has merge conflicts', { class: 's-failed' });
  if (item.rq?.length) add(`Waiting for review from ${item.rq.map(orYou).join(', ')}`);
  if (item.as.length) add(`Assigned to ${item.as.map(orYou).join(', ')}`);
  if (item.lb.length) add(`Labels: ${item.lb.map((label) => label.n).join(', ')}`);
  return facts;
}

/* ---------- why it is here ---------- */

/** @param {Thread} thread */
function reason({ item, box, lead }) {
  const did = `${lead.who} ${lead.text}`;
  const hidden = box === 'filtered';
  const title = hidden
    ? 'Hidden by your rules'
    : did + (lead.event ? ` on ${day(lead.event.at)}` : '');
  const sentences = [
    connection(item),
    item.raw
      ? 'Fetching the details from GitHub.'
      : item.k === 'gh' &&
        'GitHub gives only the title and reason for this one, so open it there for the rest.',
    hidden && `Latest: ${did}.`,
    ruleSentence(item, lead),
  ];
  return h(
    'section',
    { class: 'reason' },
    h('h3', {}, title),
    h(
      'p',
      {},
      `${sentences.filter(Boolean).join(' ')} `,
      h(
        'button',
        { data: { focus: 'details:rules' }, onclick: () => showRules(item.r) },
        'Change rules',
      ),
    ),
  );
}

/** @param {Item} item */
function connection(item) {
  if (item.rel.length) {
    return `You’re connected because ${item.rel.map((how) => CONNECTION[how]).join(', ')}.`;
  }
  if (item.k !== 'issue' && item.k !== 'pr') return '';
  return `You have no part in this thread; it shows because you follow ${shortRepo(item.r)}.`;
}

/** The rule that let the thread in or kept it out. @param {Item} item @param {Thread['lead']} lead */
function ruleSentence(item, lead) {
  const byBot = lead.event?.b && !botsReach(item, state.rules);
  const kind = KIND.get(byBot ? 'bots' : lead.kind);
  if (!kind) return '';
  const words = new Map([
    ['all', kind.onOff ? 'on' : 'every thread'],
    ['inv', 'if I’m involved'],
    ['mine', 'only mine'],
    ['off', 'off'],
  ]);
  const level = words.get(levelFor(state.rules, item.r, kind.key));
  return `Rule for “${kind.name}” in ${shortRepo(item.r)}: ${level}.`;
}

/* ---------- what happened ---------- */

/** Kinds where someone says something. */
const TALK = [
  'comment',
  'approved',
  'changes_requested',
  'review_comment',
  'security',
  'ci_failed',
];
/** Kinds that say nothing by themselves, so the description is worth showing with them. */
const WORDLESS = ['review_requested', 'assigned', 'ready', 'merged', 'closed'];

/** @param {ThreadEvent} event */
const isOpening = (event) => event.k.startsWith('opened');

/** @param {Thread} thread */
function activity({ item, box, shown }) {
  const { me } = state.meta;
  const reasons = new Set(shown.map((hit) => hit.event));
  const main = item.ev.filter(
    (event) => reasons.has(event) || (TALK.includes(event.k) && !event.old && !event.b),
  );
  const rest = item.ev.filter(
    (event) => !main.includes(event) && event.k !== 'own' && !isOpening(event),
  );
  /** @param {ThreadEvent} event */
  const isNew = (event) =>
    box === 'inbox' &&
    event.w !== me &&
    reasons.has(event) &&
    event.at > state.readBefore;
  return [
    // the description below stands for the opening, when there is one
    ...main
      .filter((event) => !(isOpening(event) && item.b))
      .map((event) => eventBlock(item, event, isNew(event))),
    item.b &&
      h(
        'details',
        {
          data: { fold: 'description' },
          open: main.every((event) => isOpening(event) || WORDLESS.includes(event.k)),
        },
        h('summary', {}, `Description by ${orYou(item.a)}, ${day(item.c)}`),
        markdown(item.b, me),
      ),
    rest.length > 0 &&
      h(
        'details',
        { data: { fold: 'rest' } },
        h('summary', {}, 'Other activity: bots, commits, labels and links'),
        rest.map((event) => eventBlock(item, event)),
      ),
    Boolean(item.more) &&
      h('p', { class: 'note' }, `${count(item.more ?? 0, 'earlier event')} on GitHub`),
  ];
}

/** Kinds whose text belongs in the line that says what happened. */
const IN_LINE = ['labeled', 'planning', 'renamed'];
/** Kinds whose text isn't something a person wrote for you to read. */
const NO_SPEECH = [...IN_LINE, 'xref', 'commits'];

/** @param {Item} item @param {ThreadEvent} event @param {boolean} [isNew] */
function eventBlock(item, event, isNew = false) {
  const own = event.w === state.meta.me;
  const kinds = kindsOf(event);
  const kind = kinds.find((kind) => DIRECT.has(kind)) ?? kinds[0];
  const did = own
    ? ownDeed(item, event)
    : deed(item, event, kind ?? event.k, state.meta.me);
  const speech = Boolean(event.x) && !NO_SPEECH.includes(event.k);
  const notes = event.il ?? [];
  const large = speech || notes.length > 0;
  const missing = (event.iln ?? 0) - notes.length;
  const linksElsewhere = event.k === 'xref';
  return h(
    'article',
    { class: large ? 'ev' : 'ev min' },
    face(event.w, large),
    h(
      'div',
      {},
      h(
        'div',
        { class: 'hd' },
        h('strong', {}, own ? 'You' : event.w),
        h(
          'span',
          {},
          IN_LINE.includes(event.k) && event.x ? `${did}: ${event.x}` : did,
        ),
        linksElsewhere && link(event.u, {}, event.x),
        linksElsewhere ? timeAgo(event.at) : link(event.u, {}, timeAgo(event.at)),
        isNew && h('span', { class: 'tag' }, 'New'),
        !own && Boolean(kind) && adjustRule(item, event),
      ),
      event.k === 'commits' && event.x && commitList(event.x),
      speech && markdown(event.x ?? '', state.meta.me),
      notes.map(codeNote),
      missing > 0 &&
        h('p', { class: 'note' }, `${count(missing, 'more code comment')} on GitHub`),
    ),
  );
}

/** @param {Item} item @param {ThreadEvent} event */
function adjustRule(item, event) {
  /** @param {MouseEvent} click */
  const onclick = (click) =>
    openRuleMenu(/** @type {HTMLElement} */ (click.currentTarget), item, event);
  return h(
    'button',
    {
      class: 'tune',
      'aria-haspopup': 'dialog',
      data: { focus: `event:${event.k}:${event.at}` },
      onclick,
    },
    'Adjust rule',
  );
}

/** @param {string} titles */
const commitList = (titles) =>
  h(
    'div',
    { class: 'md' },
    h(
      'ul',
      {},
      titles.split('\n').map((title) => h('li', {}, title)),
    ),
  );

/** @param {import('./types.js').CodeNote} note */
function codeNote(note) {
  /** @param {string} line */
  const change = (line) => ({ '+': 'p', '-': 'm' })[line[0]];
  return h(
    'div',
    { class: 'il' },
    link(note.u, { class: 'path' }, note.p + (note.l ? `, line ${note.l}` : '')),
    note.h &&
      h(
        'pre',
        {},
        note.h
          .split('\n')
          .map((line) => h('span', { class: change(line) }, `${line}\n`)),
      ),
    markdown(note.x, state.meta.me),
  );
}
