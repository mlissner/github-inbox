/**
 * The open thread: what it is, why it is here, and what people said.
 *
 * @import {CodeComment, Image, Item, Reference, Thread, ThreadEvent} from './types.js'
 */
import { closeThread, showRules } from './actions.js';
import { actionButtons } from './buttons.js';
import { $, h, link, present, webAddress } from './dom.js';
import { earlierOf, loadEarlier, retryEarlier, showMoreEarlier } from './earlier.js';
import { icon } from './icons.js';
import { stateIcon } from './list.js';
import { markdown } from './markdown.js';
import { openRuleMenu } from './menus.js';
import { face } from './people.js';
import { startDrawing } from './pictures.js';
import { reactionRow } from './reaction-row.js';
import { followReactions, reactionsFailed, retryReactions } from './reactions.js';
import { botsReach, DIRECT, hasRule, kindOf, kindsOf, levelFor } from './rules.js';
import { state, threadOf } from './state.js';
import { timeAgo } from './status.js';
import { day, when } from './time.js';
import {
  CONNECTION,
  count,
  deed,
  earlierWords,
  kindWord,
  ownDeed,
  plain,
  shortRepo,
} from './words.js';

export function drawDetails() {
  const pane = $('thread');
  const thread = threadOf(state.openId);
  $('pane').hidden = !thread;
  if (!thread) {
    state.openId = '';
    pane.dataset.id = '';
    pane.replaceChildren();
    return;
  }
  const { item } = thread;
  const same = pane.dataset.id === item.id;
  const unfolded = same ? foldState(pane) : new Map();
  const scroll = same ? pane.scrollTop : 0;
  pane.dataset.id = item.id;
  startDrawing(!same);
  pane.replaceChildren(
    ...present([toolbar(item), heading(item), reason(thread), ...activity(thread)]),
  );
  for (const fold of pane.querySelectorAll('details')) {
    fold.open = unfolded.get(fold.dataset.fold) ?? fold.open;
  }
  pane.scrollTop = scroll;
  followReactions(item.id, reactable(pane), !same);
}

/** The texts on the screen that can have reactions. @param {HTMLElement} pane */
const reactable = (pane) =>
  [...pane.querySelectorAll('div')].flatMap(({ dataset }) => dataset.text ?? []);

/** Which parts are folded open, to keep them so when the thread is drawn again. @param {HTMLElement} pane */
const foldState = (pane) =>
  new Map(
    [...pane.querySelectorAll('details')].map((fold) => [fold.dataset.fold, fold.open]),
  );

/** @param {string} who */
const orYou = (who) => (who === state.status.login ? 'you' : who);

/* ---------- the top ---------- */

/** @param {Item} item */
function toolbar(item) {
  const url = webAddress(item.url);
  return h(
    'div',
    { class: 'pbar' },
    actionButtons([item.id], 'details'),
    url &&
      link(
        url,
        {
          class: 'btn',
          data: { focus: 'details:github', tip: 'Open on GitHub', key: 'o' },
        },
        icon('external'),
        'Open on GitHub',
      ),
    h(
      'button',
      {
        class: 'icon',
        'aria-label': 'Close details',
        data: { focus: 'details:close', tip: 'Close', key: 'Esc' },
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
      `${item.repo}, ${kindWord(item)}${item.number ? ` #${item.number}` : ''}`,
    ),
    h(
      'h2',
      { tabindex: -1, data: { focus: 'details:title' } },
      link(item.url, {}, h('bdi', {}, item.title)),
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
  /** @param {string} text @param {import('./dom.js').Props} [props] */
  const add = (text, props) => facts.push(h('span', props, text));

  if (item.state) {
    const words = STATES[item.state] ?? item.state;
    const className = `state s-${item.state.split(' ')[0]}`;
    facts.push(h('span', { class: className }, stateIcon(item), h('b', {}, words)));
  }
  if (item.created_at) {
    add(`Opened by ${orYou(item.author)} on ${day(item.created_at)}`, {
      title: when(item.created_at),
    });
  }
  if (item.pull) facts.push(...pullFacts(item.pull));
  if (item.assignees.length) add(`Assigned to ${item.assignees.map(orYou).join(', ')}`);
  if (item.labels.length) add(`Labels: ${item.labels.join(', ')}`);
  return facts;
}

/** @param {import('./types.js').Pull} pull */
function pullFacts({ files, additions, deletions, checks, conflicts, reviewers }) {
  const size = `${count(files, 'file')}, ${additions} added and ${deletions} removed lines`;
  const facts = [h('span', {}, size)];
  if (checks?.state === 'failing') {
    const names = checks.failed.slice(0, 3).join(', ');
    const props = { class: 's-failed', title: checks.failed.join(', ') };
    facts.push(h('span', props, `Checks failing: ${names}`));
  } else if (checks) {
    const className = checks.state === 'passing' ? 's-open' : 's-running';
    facts.push(h('span', { class: className }, `Checks ${checks.state}`));
  }
  if (conflicts) facts.push(h('span', { class: 's-failed' }, 'Has merge conflicts'));
  if (reviewers.length) {
    const names = reviewers.map(orYou).join(', ');
    facts.push(h('span', {}, `Waiting for review from ${names}`));
  }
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
    item.loading
      ? 'Fetching the details from GitHub.'
      : isBare(item) &&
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
        { data: { focus: 'details:rules' }, onclick: () => showRules(item.repo) },
        'Change rules',
      ),
    ),
  );
}

/** Nothing is known but what the notification says. @param {Item} item */
const isBare = (item) => !item.state && !item.events.some((event) => event.text);

/** @param {Item} item */
function connection(item) {
  if (item.relations.length) {
    return `You’re connected because ${item.relations.map((how) => CONNECTION[how]).join(', ')}.`;
  }
  if (!item.created_at) return ''; // not known
  return `You have no part in this thread; it shows because you follow ${shortRepo(item.repo)}.`;
}

/** The rule that let the thread in or kept it out. @param {Item} item @param {Thread['lead']} lead */
function ruleSentence(item, lead) {
  const byBot = lead.event?.bot && !botsReach(item, state.rules);
  const key = byBot ? 'bots' : lead.kind;
  if (!key || !hasRule(key)) return '';
  const kind = kindOf(key);
  const words = new Map([
    ['all', kind.onOff ? 'on' : 'every thread'],
    ['inv', 'if I’m involved'],
    ['mine', 'only mine'],
    ['off', 'off'],
  ]);
  const level = words.get(levelFor(state.rules, item.repo, kind.key));
  return `Rule for “${kind.name}” in ${shortRepo(item.repo)}: ${level}.`;
}

/* ---------- what happened ---------- */

/** Kinds where someone says something. */
const TALK = [
  'comment',
  'approved',
  'changes_requested',
  'review_comment',
  'security',
  'run_failed',
];
/** Kinds that say nothing by themselves, so the description is worth showing with them. */
const WORDLESS = ['review_requested', 'assigned', 'ready', 'merged', 'closed'];

/** @param {ThreadEvent} event */
const isOpening = (event) => event.kind.startsWith('opened');

/** @param {Thread} thread */
function activity({ item, box, shown, lead }) {
  const { login: me } = state.status;
  const reasons = new Set(shown.map((hit) => hit.event));
  const main = item.events.filter(
    (event) => reasons.has(event) || (TALK.includes(event.kind) && !event.bot),
  );
  const rest = item.events.filter(
    (event) => !main.includes(event) && !isOpening(event),
  );
  /** @param {ThreadEvent} event */
  const isNew = (event) =>
    box === 'inbox' &&
    event.actor !== me &&
    reasons.has(event) &&
    event.at > state.readBefore;
  // what brought you here, or all there is to read
  const isMessage =
    (lead.event !== null && isOpening(lead.event)) ||
    main.every(
      (event) => event.context || isOpening(event) || WORDLESS.includes(event.kind),
    );
  // the description stands for the opening, when there is one
  const told = main
    .filter((event) => !(isOpening(event) && item.description))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  // a request that still stands can be older than the comments that are left out
  const { count: left, last_at: until } = item.earlier;
  const split = told.filter((event) => left > 0 && event.at < until).length;
  /** @param {ThreadEvent} event */
  const block = (event) => eventBlock(item, event, isNew(event));
  return [
    item.description && description(item, isMessage),
    ...told.slice(0, split).map(block),
    left > 0 && earlierComments(item),
    ...told.slice(split).map(block),
    rest.length > 0 &&
      h(
        'details',
        { data: { fold: 'rest' } },
        h('summary', {}, 'Other activity: bots, commits, labels and links'),
        rest.map((event) => eventBlock(item, event)),
      ),
    item.omitted_events > 0 &&
      h(
        'p',
        { class: 'note' },
        `${count(item.omitted_events, 'earlier event')} on GitHub`,
      ),
    reactionsFailed(item.id) &&
      h(
        'p',
        { class: 'note' },
        'The reactions could not be loaded. ',
        h(
          'button',
          {
            class: 'x',
            data: { focus: 'details:reactions-retry' },
            onclick: retryReactions,
          },
          'Try again',
        ),
      ),
  ];
}

/** The comments between the ones on the screen, for you to open. @param {Item} item */
function earlierComments(item) {
  const { events, left, next, failed } = earlierOf(item);
  const fold = h(
    'details',
    { data: { fold: 'earlier' } },
    h('summary', { data: { focus: 'details:earlier' } }, earlierWords(item)),
    !events && !failed && h('p', { class: 'note' }, 'Loading…'),
    failed &&
      h(
        'p',
        { class: 'note' },
        'These could not be loaded. ',
        h(
          'button',
          {
            data: { focus: 'details:earlier-retry' },
            onclick: () => retryEarlier(item),
          },
          'Try again',
        ),
      ),
    left > 0 &&
      h(
        'button',
        {
          class: 'btn',
          data: { focus: 'details:earlier-more' },
          onclick: showMoreEarlier,
        },
        next < left
          ? `Show ${next} more of the ${left} before these`
          : `Show the ${left} before these`,
      ),
    events?.map((event) => eventBlock(item, event)),
  );
  // also when a redraw opens it again, perhaps for a thread that has changed
  fold.addEventListener('toggle', () => {
    if (fold.open) loadEarlier(item);
  });
  return fold;
}

/** A description longer than this starts folded, so that the comments stay in sight. */
const LONG = { characters: 500, lines: 10 };

/** @param {Item} item @param {boolean} isMessage Never fold it, however long it is. */
function description(item, isMessage) {
  const { description: text } = item;
  const long = text.length > LONG.characters || text.split('\n').length > LONG.lines;
  return h(
    'details',
    { data: { fold: 'description' }, open: isMessage || !long },
    h(
      'summary',
      {},
      `Description by ${orYou(item.author)}, ${day(item.created_at)}`,
      long && h('span', { class: 'preview' }, plain(text).slice(0, LONG.characters)),
    ),
    comment(item, { ...item, text }),
    reactionRow(item.id, item.node_id, 'the description'),
  );
}

/** Kinds whose text belongs in the line that says what happened. */
const IN_LINE = ['labeled', 'planning', 'renamed'];
/** Kinds whose text isn't something a person wrote for you to read. */
const NO_SPEECH = [...IN_LINE, 'cross_reference', 'commits'];

/** @param {Item} item @param {ThreadEvent} event @param {boolean} [isNew] */
function eventBlock(item, event, isNew = false) {
  const own = event.actor === state.status.login;
  const kinds = kindsOf(event);
  const kind = kinds.find((kind) => DIRECT.has(kind)) ?? kinds[0];
  const did = own
    ? ownDeed(item, event)
    : deed(item, event, kind ?? event.kind, state.status.login);
  const speech = Boolean(event.text) && !NO_SPEECH.includes(event.kind);
  const notes = event.code_comments;
  const large = speech || notes.length > 0;
  const missing = event.code_comment_count - notes.length;
  const linksElsewhere = event.kind === 'cross_reference';
  return h(
    'article',
    { class: large ? 'ev' : 'ev min' },
    face(event.actor, large),
    h(
      'div',
      {},
      h(
        'div',
        { class: 'hd' },
        h('strong', {}, own ? 'You' : event.actor),
        h(
          'span',
          {},
          IN_LINE.includes(event.kind) && event.text ? `${did}: ${event.text}` : did,
        ),
        linksElsewhere && link(event.url, {}, event.text),
        linksElsewhere ? timeAgo(event.at) : link(event.url, {}, timeAgo(event.at)),
        isNew && h('span', { class: 'tag' }, 'New'),
        !own && Boolean(kind) && adjustRule(item, event),
      ),
      event.kind === 'commits' && event.text && commitList(event.text),
      speech && comment(item, event),
      speech &&
        reactionRow(
          item.id,
          event.node_id,
          `${own ? 'your comment' : `the comment by ${event.actor}`}, ${when(event.at)}`,
        ),
      notes.map((note) => codeNote(item, note)),
      missing > 0 &&
        h('p', { class: 'note' }, `${count(missing, 'more code comment')} on GitHub`),
    ),
  );
}

/**
 * @param {Item} item
 * @param {{text: string, references?: Reference[], images?: Image[]}} said
 */
const comment = (item, { text, references, images }) =>
  markdown(text, state.status.login, item.repo.split('/')[0], references, images);

/** @param {Item} item @param {ThreadEvent} event */
function adjustRule(item, event) {
  const name = `event:${event.kind}:${event.at}`;
  const onclick = () => openRuleMenu(name, item, event);
  return h(
    'button',
    {
      class: 'tune',
      'aria-haspopup': 'dialog',
      data: { focus: name },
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

/** @param {Item} item @param {CodeComment} note */
function codeNote(item, note) {
  /** @param {string} line */
  const change = (line) => ({ '+': 'p', '-': 'm' })[line[0]];
  return h(
    'div',
    { class: 'il' },
    link(
      note.url,
      { class: 'path' },
      note.path + (note.line ? `, line ${note.line}` : ''),
    ),
    note.diff &&
      h(
        'pre',
        {},
        note.diff
          .split('\n')
          .map((line) => h('span', { class: change(line) }, `${line}\n`)),
      ),
    comment(item, note),
    reactionRow(item.id, note.node_id, `the comment on ${note.path}`),
  );
}
