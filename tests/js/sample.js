/**
 * Made-up threads for the tests. src/github_inbox/model.py describes the shapes.
 *
 * @import {CodeComment, Item, Mark, Pull, Rules, ThreadEvent} from '../../src/github_inbox/web/js/types.js'
 */
import { UNMARKED } from '../../src/github_inbox/web/js/marks.js';

export const ME = 'sam-reader';
export const NOW = '2026-03-10T15:00:00Z';

/** A time before NOW, or before `from`. @param {{days?: number, hours?: number, minutes?: number}} ago */
export const before = ({ days = 0, hours = 0, minutes = 0 }, from = NOW) =>
  new Date(Date.parse(from) - ((days * 24 + hours) * 60 + minutes) * 60e3)
    .toISOString()
    .replace(/\.\d+Z$/, 'Z');

/** @param {string} kind @param {string} at @param {Partial<ThreadEvent>} [more] @returns {ThreadEvent} */
export const event = (kind, at, more = {}) => ({
  kind,
  actor: 'ana-lopez',
  at,
  text: '',
  url: '',
  bot: false,
  mentions_me: false,
  team: '',
  team_review: false,
  code_comments: [],
  code_comment_count: 0,
  commit_count: 0,
  context: false,
  ...more,
});

/** @param {Partial<CodeComment>} [more] @returns {CodeComment} */
export const codeComment = (more = {}) => ({
  path: 'src/north.py',
  line: 12,
  text: '',
  url: '',
  diff: '',
  ...more,
});

/** @param {Partial<Pull>} [more] @returns {Pull} */
export const pull = (more = {}) => ({
  review_requested: false,
  reviewers: [],
  conflicts: false,
  additions: 10,
  deletions: 2,
  files: 3,
  checks: null,
  ...more,
});

/** @param {Partial<Item>} [more] @returns {Item} */
export const item = (more = {}) => ({
  id: 'acme/atlas#1',
  version: before({ days: 9 }),
  loading: false,
  repo: 'acme/atlas',
  number: 1,
  kind: 'issue',
  subject: 'issue',
  title: 'Map labels overlap',
  url: 'https://github.com/acme/atlas/issues/1',
  state: 'open',
  author: 'ben-okafor',
  description: '',
  created_at: before({ days: 9 }),
  updated_at: before({ days: 1 }),
  my_last_action_at: '',
  relations: [],
  labels: [],
  assignees: [],
  comment_count: 0,
  events: [],
  omitted_events: 0,
  earlier: { count: 0, bots: 0, last_at: '' },
  pull: null,
  ...more,
});

/** @param {Partial<Mark>} [more] @returns {Mark} */
export const mark = (more = {}) => ({ ...UNMARKED, ...more });

/** @param {Partial<Rules>} [more] @returns {Rules} */
export const rules = (more = {}) => ({ defaults: {}, repos: {}, ...more });

/** An inbox with something in each section. Times count back from `now`, so that nothing looks old in a browser. */
export function inbox(now = new Date().toISOString()) {
  /** @param {{days?: number, hours?: number, minutes?: number}} delta */
  const ago = (delta) => before(delta, now);
  /** @param {string} repo @param {number} number @param {Partial<Item>} more */
  const make = (repo, number, more) => {
    const isPull = more.kind === 'pull';
    return item({
      id: `${repo}#${number}`,
      repo,
      number,
      subject: isPull ? 'pull request' : 'issue',
      url: `https://github.com/${repo}/${isPull ? 'pull' : 'issues'}/${number}`,
      created_at: ago({ days: 4 }),
      updated_at: ago({ days: 1 }),
      version: ago({ days: 4 }),
      ...more,
    });
  };
  return [
    make('acme/atlas', 1, {
      title: 'Map labels overlap at low zoom',
      description: 'Labels collide **below zoom 4**.',
      relations: ['mentioned'],
      labels: ['bug'],
      events: [
        event('opened_issue', ago({ days: 4 }), { actor: 'ben-okafor' }),
        event('comment', ago({ hours: 3 }), { text: 'I see it on my phone too.' }),
        event('comment', ago({ minutes: 10 }), {
          actor: 'ben-okafor',
          text: `@${ME} could you check this on your screen?`,
          mentions_me: true,
          url: 'https://github.com/acme/atlas/issues/1#issuecomment-1',
        }),
      ],
    }),
    make('acme/atlas', 2, {
      kind: 'pull',
      title: 'Cache tiles on disk',
      description: 'Keeps tiles between runs.',
      relations: ['reviewer'],
      pull: pull({
        review_requested: true,
        reviewers: [ME],
        checks: { state: 'passing', failed: [] },
      }),
      events: [
        event('opened_pull', ago({ days: 4 }), { actor: 'ben-okafor' }),
        event('commits', ago({ hours: 5 }), {
          actor: 'ben-okafor',
          commit_count: 2,
          text: 'Write tiles\nRead tiles',
        }),
        event('review_requested', ago({ hours: 2 }), { actor: 'ben-okafor' }),
      ],
    }),
    make('acme/compass', 7, {
      title: 'Compass drifts near the poles',
      author: ME,
      relations: ['author'],
      events: [
        event('opened_issue', ago({ days: 4 }), { actor: ME }),
        event('comment', ago({ days: 1 }), { text: 'I can reproduce it.' }),
      ],
    }),
    make('acme/compass', 8, {
      kind: 'pull',
      title: 'Use true north',
      author: ME,
      relations: ['author'],
      events: [
        event('review_comment', ago({ hours: 20 }), {
          text: 'Two small things.',
          code_comment_count: 1,
          code_comments: [
            codeComment({
              text: 'Is this in degrees?',
              url: 'https://github.com/acme/compass/pull/8#r1',
              diff: ' def north():\n-    return 1\n+    return 0',
            }),
          ],
        }),
      ],
    }),
    make('acme/globe', 3, {
      title: 'Document the projection list',
      author: 'cleo-park',
      events: [event('opened_issue', ago({ hours: 6 }), { actor: 'cleo-park' })],
    }),
    make('acme/globe', 4, {
      kind: 'pull',
      title: 'Bump the build image',
      author: 'cleo-park',
      events: [
        event('commits', ago({ hours: 7 }), {
          actor: 'cleo-park',
          commit_count: 1,
          text: 'Bump image',
        }),
      ],
    }),
  ];
}
