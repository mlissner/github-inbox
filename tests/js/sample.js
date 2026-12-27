// Made-up threads for the tests. The shape of an item is described in src/github_inbox/feed.py.

export const ME = 'sam-reader';
export const NOW = '2026-03-10T15:00:00Z';

/** A time before NOW, or before `from`. @param {{days?: number, hours?: number, minutes?: number}} ago */
export const before = ({ days = 0, hours = 0, minutes = 0 }, from = NOW) =>
  new Date(Date.parse(from) - ((days * 24 + hours) * 60 + minutes) * 60e3)
    .toISOString()
    .replace(/\.\d+Z$/, 'Z');

/** @param {string} k @param {string} at @param {Partial<import('../../src/github_inbox/web/js/types.js').ThreadEvent>} [more] */
export const event = (k, at, more = {}) => ({ k, w: 'ana-lopez', at, ...more });

/**
 * @param {Partial<import('../../src/github_inbox/web/js/types.js').Item>} [more]
 * @returns {import('../../src/github_inbox/web/js/types.js').Item}
 */
export const item = (more = {}) => ({
  i: 'acme__atlas__1',
  r: 'acme/atlas',
  n: 1,
  k: 'issue',
  t: 'Map labels overlap',
  url: 'https://github.com/acme/atlas/issues/1',
  st: 'open',
  a: 'ben-okafor',
  c: before({ days: 9 }),
  u: before({ days: 1 }),
  b: '',
  rel: [],
  lm: '',
  lb: [],
  as: [],
  ev: [],
  ...more,
});

/** An inbox with something in each section. Times count back from `now`, so that nothing looks old in a browser. */
export function inbox(now = new Date().toISOString()) {
  /** @param {{days?: number, hours?: number, minutes?: number}} delta */
  const ago = (delta) => before(delta, now);
  /** @param {string} repo @param {number} n @param {Partial<import('../../src/github_inbox/web/js/types.js').Item>} more */
  const make = (repo, n, more) => {
    const kind = more.k === 'pr' ? 'pull' : 'issues';
    const defaults = {
      i: `${repo.replace('/', '__')}__${n}`,
      r: repo,
      n,
      url: `https://github.com/${repo}/${kind}/${n}`,
    };
    return item({ ...defaults, c: ago({ days: 4 }), u: ago({ days: 1 }), ...more });
  };
  return [
    make('acme/atlas', 1, {
      t: 'Map labels overlap at low zoom',
      b: 'Labels collide **below zoom 4**.',
      rel: ['mentioned'],
      lb: [{ n: 'bug' }],
      ev: [
        event('opened_issue', ago({ days: 4 }), { w: 'ben-okafor' }),
        event('comment', ago({ hours: 3 }), { x: 'I see it on my phone too.' }),
        event('comment', ago({ minutes: 10 }), {
          w: 'ben-okafor',
          x: `@${ME} could you check this on your screen?`,
          m: 1,
          u: 'https://github.com/acme/atlas/issues/1#issuecomment-1',
        }),
      ],
    }),
    make('acme/atlas', 2, {
      k: 'pr',
      t: 'Cache tiles on disk',
      b: 'Keeps tiles between runs.',
      rel: ['reviewer'],
      pend: 1,
      rq: [ME],
      files: 3,
      add: 10,
      rem: 2,
      ci: { s: 'passing', f: [] },
      ev: [
        event('opened_pr', ago({ days: 4 }), { w: 'ben-okafor' }),
        event('commits', ago({ hours: 5 }), {
          w: 'ben-okafor',
          n: 2,
          x: 'Write tiles\nRead tiles',
        }),
        event('review_requested', ago({ hours: 2 }), { w: 'ben-okafor' }),
      ],
    }),
    make('acme/compass', 7, {
      t: 'Compass drifts near the poles',
      a: ME,
      rel: ['author'],
      ev: [
        event('opened_issue', ago({ days: 4 }), { w: ME }),
        event('comment', ago({ days: 1 }), { x: 'I can reproduce it.' }),
      ],
    }),
    make('acme/compass', 8, {
      k: 'pr',
      t: 'Use true north',
      a: ME,
      rel: ['author'],
      ev: [
        event('review_comment', ago({ hours: 20 }), {
          x: 'Two small things.',
          iln: 1,
          il: [
            {
              p: 'src/north.py',
              l: 12,
              x: 'Is this in degrees?',
              u: 'https://github.com/acme/compass/pull/8#r1',
              h: ' def north():\n-    return 1\n+    return 0',
            },
          ],
        }),
      ],
    }),
    make('acme/globe', 3, {
      t: 'Document the projection list',
      a: 'cleo-park',
      ev: [event('opened_issue', ago({ hours: 6 }), { w: 'cleo-park' })],
    }),
    make('acme/globe', 4, {
      k: 'pr',
      t: 'Bump the build image',
      a: 'cleo-park',
      ev: [event('commits', ago({ hours: 7 }), { w: 'cleo-park', x: 'Bump image' })],
    }),
  ];
}
