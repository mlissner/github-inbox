/**
 * The rules: which activity may enter the inbox. No page here, so tests can run it.
 *
 * @import {Item, Rules, ThreadEvent} from './types.js'
 */

/**
 * @typedef {object} Kind
 * @property {string} group
 * @property {string} key
 * @property {string} name
 * @property {string} about
 * @property {string} level The level it has until you choose one.
 * @property {boolean} [onOff] It is always about you, so there is only on and off.
 */

/** @type {Kind[]} */
export const KINDS = [
  ...group('Aimed at you', [
    ['mention', 'You are mentioned', 'Someone writes your @name', 'all', true],
    ['review_requested', 'Your review is requested', 'On a pull request', 'all', true],
    ['assigned', 'You are assigned', 'To an issue or pull request', 'all', true],
    ['team_mention', 'A team is mentioned', 'Or a team is asked to review', 'all'],
  ]),
  ...group('Conversation', [
    ['comment', 'Comments', 'Replies on issues and pull requests', 'inv'],
    [
      'review_comment',
      'Review comments',
      'Notes left on the code, without a verdict',
      'inv',
    ],
    ['approved', 'Approvals', 'Someone approves a pull request', 'mine'],
    [
      'changes_requested',
      'Changes requested',
      'A reviewer blocks a pull request',
      'mine',
    ],
  ]),
  ...group('Progress', [
    ['opened_issue', 'New issues', 'Someone opens an issue', 'all'],
    ['opened_pr', 'New pull requests', 'Someone opens a pull request', 'all'],
    ['ready', 'Ready for review', 'A draft becomes ready', 'inv'],
    ['merged', 'Merges', 'A pull request is merged', 'inv'],
    ['closed', 'Closed', 'Closed without a merge', 'inv'],
    ['reopened', 'Reopened', 'A closed thread opens again', 'inv'],
    ['commits', 'New commits', 'Pushed to a pull request', 'off'],
  ]),
  ...group('Housekeeping', [
    ['renamed', 'Title changes', '', 'off'],
    ['labeled', 'Label changes', '', 'off'],
    [
      'planning',
      'Project and milestone changes',
      'Boards, milestones, sub-issues, blockers',
      'off',
    ],
    [
      'xref',
      'Linked from elsewhere',
      'Another issue or pull request refers to it',
      'off',
    ],
    [
      'other',
      'Everything else',
      'Releases, discussions and whatever GitHub gives no details for',
      'all',
    ],
  ]),
  ...group('Automation', [
    ['bots', 'Bots', 'Limits everything above when a bot does it', 'mine'],
    ['ci_failed', 'Your failed workflow runs', 'Runs that you started', 'all', true],
    ['security', 'Security alerts', 'New vulnerable dependencies', 'all', true],
  ]),
];

/**
 * @param {string} name
 * @param {[key: string, name: string, about: string, level: string, onOff?: boolean][]} rows
 * @returns {Kind[]}
 */
function group(name, rows) {
  return rows.map(([key, title, about, level, onOff = false]) => ({
    group: name,
    key,
    name: title,
    about,
    level,
    onOff,
  }));
}

const BY_KEY = new Map(KINDS.map((kind) => [kind.key, kind]));

/** Whether there is a rule for this kind of event. @param {string} key */
export const hasRule = (key) => BY_KEY.has(key);

/** @param {string} key @returns {Kind} */
export function kindOf(key) {
  const kind = BY_KEY.get(key);
  if (!kind) throw new Error(`There is no rule called ${key}`);
  return kind;
}

/** Levels from loosest to strictest, with the words on their buttons. */
const LEVELS = [
  ['all', 'Every thread'],
  ['inv', 'If I’m involved'],
  ['mine', 'Only mine'],
  ['off', 'Off'],
];
const ON_OFF = [
  ['all', 'On'],
  ['off', 'Off'],
];
/** @param {Kind} kind */
export const levelsOf = (kind) => (kind.onOff ? ON_OFF : LEVELS);

/** Kinds that are about you whoever's thread it is. They also bring back a snoozed thread. */
export const DIRECT = new Set(['mention', 'review_requested', 'assigned']);

/** The server keys rules by a repository name without punctuation. @param {string} repo */
export const repoKey = (repo) => repo.replace(/[^\w-]/g, '_');

/** @type {Map<string, number>} */
const REACH = new Map([
  ['off', 0],
  ['mine', 1],
  ['inv', 2],
  ['all', 3],
]);

/**
 * The level in force: the repository's own, else your default, else the built-in one.
 *
 * @param {Rules} rules
 * @param {string} repo '' for the defaults.
 * @param {string} kind
 */
export function levelFor(rules, repo, kind) {
  const own = rules.repos[repoKey(repo)]?.[kind] ?? '';
  const usual = rules.def[kind] ?? '';
  // '' stands for "no choice", here and on the server
  return [own, usual].find((level) => REACH.has(level)) ?? kindOf(kind).level;
}

/**
 * How far a thread is from you: 1 yours, 2 one you take part in, 3 anyone's.
 *
 * @param {Item} item
 */
export function distance(item) {
  if (item.rel.includes('author') || item.rel.includes('assignee')) return 1;
  return item.rel.length ? 2 : 3;
}

/** @param {string} level @param {number} far */
export const reaches = (level, far) => (REACH.get(level) ?? 0) >= far;

/**
 * The kinds an event counts as. A comment can also be a mention.
 *
 * @param {ThreadEvent} event
 */
export function kindsOf(event) {
  const kinds = [];
  if (event.m) kinds.push('mention');
  if (event.tm) kinds.push('team_mention');
  if (event.k !== 'team_mention') kinds.push(event.k);
  return kinds.filter((kind) => hasRule(kind));
}

/** @param {Item} item @param {Rules} rules */
export const botsReach = (item, rules) =>
  reaches(levelFor(rules, item.r, 'bots'), distance(item));

/**
 * The kind that lets an event into the inbox, or null when the rules keep it out.
 *
 * @param {Item} item
 * @param {ThreadEvent} event
 * @param {Rules} rules
 * @param {string} me
 */
export function admittedAs(item, event, rules, me) {
  if (event.w === me || event.old) return null;
  if (event.b && !botsReach(item, rules)) return null;
  const far = distance(item);
  const fits = kindsOf(event).find((kind) =>
    reaches(levelFor(rules, item.r, kind), DIRECT.has(kind) ? 1 : far),
  );
  return fits ?? null;
}
