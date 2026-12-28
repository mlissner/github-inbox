/**
 * Puts activity into words: who did what, and why it is here.
 *
 * @import {Hit, Item, Lead, Thread, ThreadEvent} from './types.js'
 */

const QUOTE_LENGTH = 260;

/** @param {Item} item */
const thing = (item) => (item.kind === 'pull' ? 'pull request' : 'issue');

/** @param {number} n @param {string} one @param {string} [many] */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a thread leaves out, for you to open. @param {Item} item */
export function earlierWords({ kind, earlier }) {
  const { count: all, bots } = earlier;
  const what =
    kind === 'pull'
      ? count(all, 'earlier comment or review', 'earlier comments and reviews')
      : count(all, 'earlier comment');
  if (!bots) return what;
  if (bots === all) return `${what}, ${all === 1 ? 'by a bot' : 'all by bots'}`;
  return `${what}, ${bots} by ${bots === 1 ? 'a bot' : 'bots'}`;
}

/** The repository's name without its owner. @param {string} repo */
export const shortRepo = (repo) => repo.split('/')[1] ?? repo;

/** @param {Item} item */
export function kindWord(item) {
  if (item.kind === 'run') return 'workflow run';
  return item.kind === 'issue' || item.kind === 'pull' ? thing(item) : item.subject;
}

/** How you are connected to a thread, to follow "because". @type {Record<string, string>} */
export const CONNECTION = {
  author: 'you opened it',
  assignee: 'you’re assigned',
  reviewer: 'you were asked to review',
  reviewed: 'you reviewed it',
  commented: 'you commented',
  mentioned: 'you were mentioned',
};

/** @param {Item} item @param {string} me */
function whose(item, me) {
  if (item.author === me) return `your ${thing(item)}`;
  if (item.assignees.includes(me)) return `the ${thing(item)} assigned to you`;
  return `this ${thing(item)}`;
}

/**
 * What someone did, to follow their name.
 *
 * @param {Item} item
 * @param {ThreadEvent} event
 * @param {string | null} kind Which side of the event to tell, as it can also be a mention.
 * @param {string} me
 */
export function deed(item, event, kind, me) {
  const it = whose(item, me);
  switch (kind) {
    case 'mention':
      return event.kind.startsWith('opened')
        ? `mentioned you when opening this ${thing(item)}`
        : 'mentioned you';
    case 'team_mention':
      if (!event.team) return 'mentioned a team you’re on';
      return event.team_review
        ? `asked @${event.team} to review`
        : `mentioned @${event.team}`;
    case 'review_requested':
      return 'asked for your review';
    case 'assigned':
      return 'assigned this to you';
    case 'approved':
      return `approved ${it}`;
    case 'changes_requested':
      return `requested changes on ${it}`;
    case 'review_comment':
      return event.code_comment_count
        ? `left ${count(event.code_comment_count, 'code comment')} on ${it}`
        : `reviewed ${it}`;
    case 'comment':
      return `commented on ${it}`;
    case 'opened_issue':
      return 'opened this issue';
    case 'opened_pull':
      return 'opened this pull request';
    case 'merged':
      return `merged ${it}`;
    case 'closed':
      return `closed ${it}`;
    case 'reopened':
      return `reopened ${it}`;
    case 'ready':
      return 'marked this ready for review';
    case 'commits':
      return event.commit_count > 1
        ? `pushed ${event.commit_count} commits`
        : 'pushed a commit';
    case 'renamed':
      return 'changed the title';
    case 'labeled':
      return 'changed labels';
    case 'planning':
      return 'updated planning fields';
    case 'cross_reference':
      return 'linked to this';
    case 'run_failed':
      return 'reported a failure in a run you started';
    case 'security':
      return 'found a vulnerable dependency';
    case 'other':
      return item.kind === 'release'
        ? 'published this release'
        : 'reported new activity';
    default:
      return 'updated this';
  }
}

/** The same for something you did yourself. @param {Item} item @param {ThreadEvent} event */
export function ownDeed(item, event) {
  /** @type {Record<string, string>} */
  const own = {
    comment: 'commented',
    review_comment: 'reviewed',
    approved: 'approved this',
    changes_requested: 'requested changes',
    merged: 'merged this',
    closed: 'closed this',
    reopened: 'reopened this',
  };
  return own[event.kind] ?? deed(item, event, event.kind, '');
}

/** The kinds that explain a thread best, best first. */
const TELLING = [
  'mention',
  'review_requested',
  'changes_requested',
  'assigned',
  'approved',
  'run_failed',
  'security',
  'team_mention',
  'comment',
  'review_comment',
  'opened_issue',
  'opened_pull',
  'reopened',
  'ready',
  'merged',
  'closed',
  'commits',
  'renamed',
  'cross_reference',
  'labeled',
  'planning',
];

/**
 * The one event that best explains why a thread is here. Of equals, the newest.
 *
 * @param {Item} item
 * @param {Hit[]} shown
 * @param {string} me
 * @returns {Lead}
 */
export function leadOf(item, shown, me) {
  /** @param {Hit} hit */
  const rank = (hit) => {
    const place = TELLING.indexOf(hit.kind || hit.event.kind);
    return place < 0 ? TELLING.length : place;
  };
  const [best] = [...shown].sort(
    (a, b) => rank(a) - rank(b) || (a.event.at < b.event.at ? 1 : -1),
  );
  if (!best)
    return {
      kind: null,
      event: null,
      who: item.author,
      text: 'Nothing new',
      quote: '',
    };
  const { event } = best;
  const kind = best.kind || event.kind;
  const quote = quoteOf(item, event, kind === 'mention' ? me : '');
  return { kind, event, who: event.actor, text: deed(item, event, kind, me), quote };
}

/**
 * Markdown as one line of plain text. Comments come from anyone, so every pattern here
 * must take time in proportion to the text: each run stops where the next could start.
 *
 * @param {string | undefined} markdown
 */
export function plain(markdown) {
  return (markdown ?? '')
    .replace(/```[\s\S]*?(```|$)/g, ' [code] ')
    .replace(/<\/?[a-z][^<>]*(>|$)/gi, ' ')
    .replace(/!\[[^\][]*\]\([^()\n]*\)/g, '(image) ')
    .replace(/\[([^\][]+)\]\([^)\n]{0,500}\)/g, '$1')
    .split('\n')
    .filter((line) => !/^\s*(>|[-:| ]+$)/.test(line)) // quotes, rules and table borders
    .map((line) => line.replace(/^\s*#+\s/, ''))
    .join(' ')
    .replace(/[*`|]+|\b_|_\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The words to quote in a row.
 *
 * @param {Item} item
 * @param {ThreadEvent} event
 * @param {string} name When given, quote the part that names this person.
 */
function quoteOf(item, event, name) {
  const notes = event.code_comments;
  const aboutAll = [
    'opened_issue',
    'opened_pull',
    'review_requested',
    'assigned',
    'ready',
  ];
  const quote =
    plain(event.text) ||
    plain(notes[0]?.text) ||
    (aboutAll.includes(event.kind) ? plain(item.description) : '');
  if (name) {
    for (const text of [
      quote,
      ...notes.map((note) => plain(note.text)),
      plain(item.description),
    ]) {
      const place = text.toLowerCase().indexOf(`@${name.toLowerCase()}`);
      if (place < 0) continue;
      // deep in a long comment: start a few words before the name
      const from = place > 50 ? text.indexOf(' ', place - 40) + 1 : 0;
      return (from ? '… ' : '') + text.slice(from, from + QUOTE_LENGTH);
    }
  }
  return quote.slice(0, QUOTE_LENGTH);
}

/** Two names, then how many others. @param {ThreadEvent[]} events */
function names(events) {
  const who = [...new Set(events.map((event) => event.actor))];
  if (who.length < 3) return who.join(' and ');
  return `${who[0]}, ${who[1]} and ${count(who.length - 2, 'other')}`;
}

/**
 * What else happened, in words and never as a bare number.
 *
 * @param {Thread} thread
 * @returns {string[]}
 */
export function alsoHappened({ shown, lead, waiting, back, early }) {
  /** @type {Record<string, ThreadEvent[]>} */
  const rest = {};
  for (const { event } of shown) {
    if (event === lead.event) continue;
    rest[event.kind] ??= [];
    rest[event.kind].push(event);
  }
  const out = [];
  if (early) out.push('back early from snooze');
  if (back) out.push('back in the inbox');
  const talk = [
    ['comment', 'comment', 'comments'],
    ['review_comment', 'code review', 'code reviews'],
    ['approved', 'approval', 'approvals'],
    ['changes_requested', 'request for changes', 'requests for changes'],
  ];
  for (const [kind, one, many] of talk) {
    const events = rest[kind];
    if (!events) continue;
    const more = lead.event?.kind === kind ? 'more ' : '';
    out.push(`${count(events.length, more + one, more + many)} from ${names(events)}`);
  }
  if (rest.commits) {
    const commits = rest.commits.reduce(
      (sum, event) => sum + (event.commit_count || 1),
      0,
    );
    out.push(count(commits, 'new commit'));
  }
  if (rest.merged) out.push(`merged by ${rest.merged[0].actor}`);
  else if (rest.closed) out.push(`closed by ${rest.closed.at(-1)?.actor}`);
  const asked = rest.review_requested?.at(-1);
  if (asked && lead.kind !== 'review_requested')
    out.push(`${asked.actor} asked for your review`);
  else if (waiting && lead.kind !== 'review_requested')
    out.push('your review is still requested');
  return out;
}
