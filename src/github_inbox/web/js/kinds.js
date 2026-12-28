/**
 * The filter for pull requests, issues and the rest. No page here, so tests can run it.
 *
 * @import {Item, Kind} from './types.js'
 */

/** @type {[kind: Kind, label: string, about: string][]} */
export const KINDS = [
  ['', 'All types', 'Pull requests, issues and everything else together'],
  ['pull', 'PRs', 'Only pull requests'],
  ['issue', 'Issues', 'Only issues'],
  ['other', 'Other', 'Only the rest, such as releases, discussions and workflow runs'],
];

/** What to call threads of a kind. @type {Record<Kind, [one: string, many: string]>} */
export const NOUNS = {
  '': ['thread', 'threads'],
  pull: ['PR', 'PRs'],
  issue: ['issue', 'issues'],
  other: ['other', 'others'],
};

/** Every item has exactly one kind, so nothing is out of reach. @param {Item} item @returns {Kind} */
export const kindOf = ({ kind }) =>
  kind === 'pull' || kind === 'issue' ? kind : 'other';

const KEY = 'github-inbox-kind';

/** The filter you last chose in this browser. @returns {Kind} */
export function savedKind() {
  const saved = localStorage.getItem(KEY);
  return KINDS.find(([kind]) => kind === saved)?.[0] ?? '';
}

/** @param {Kind} kind */
export const saveKind = (kind) => localStorage.setItem(KEY, kind);
