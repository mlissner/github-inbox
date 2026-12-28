/**
 * Which people and teams to suggest while you write an @-mention.
 *
 * @import {Item, Mentionable} from './types.js'
 */

const LOGIN = /^[a-z\d][\w-]*$/i;
const MOST = 8;

/**
 * @typedef {object} Unfinished A mention that you are writing.
 * @property {number} start Where its @ is.
 * @property {number} end Where the word around the cursor ends.
 * @property {string} query What is between the @ and the cursor.
 */

/**
 * The mention at the cursor. An @ in an address or in code doesn't begin one.
 *
 * @param {string} text @param {number} cursor
 * @returns {Unfinished | undefined}
 */
export function mentionAt(text, cursor) {
  const before = text.slice(0, cursor);
  const query = before.match(/(?<![\w`/.@-])@([\w-]*(?:\/[\w-]*)?)$/)?.[1];
  if (query === undefined || inCode(before)) return undefined;
  const rest = text.slice(cursor).match(/^[\w-]*(?:\/[\w-]*)?/)?.[0] ?? '';
  return { start: cursor - query.length - 1, end: cursor + rest.length, query };
}

/** Whether code that began in this text is still open at its end. @param {string} text */
function inCode(text) {
  const lines = text.split('\n');
  let fence = '';
  for (const line of lines) {
    const found = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (!found) continue;
    if (!fence) fence = found;
    else if (found.startsWith(fence)) fence = '';
  }
  const ticks = lines.at(-1)?.match(/`/g) ?? [];
  return fence !== '' || ticks.length % 2 === 1;
}

/**
 * The people in a thread, those who did something last first. Bots are left out, and so
 * are the authors of commits, whose names aren't logins.
 *
 * @param {Item} item @param {string} me
 */
export function peopleHere({ author, assignees, pull, events }, me) {
  if (!author) return []; // the details aren't here yet
  const actors = events
    .filter(({ bot, kind }) => !bot && kind !== 'commits')
    .map(({ actor }) => actor)
    .reverse();
  const all = [...actors, author, ...(pull?.reviewers ?? []), ...assignees];
  return [...new Set(all)].filter(
    (who) => LOGIN.test(who) && who !== me && who !== 'ghost',
  );
}

/** Lower case and without accents, to find López by "lop". @param {string} text */
const simple = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * How well someone fits: 0 is best, and undefined is not at all.
 *
 * @param {Mentionable} who @param {string} query
 */
function fit({ handle, name }, query) {
  const full = simple(handle);
  const words = [full, full.split('/')[1] ?? '', ...simple(name).split(/\s+/)];
  if (full === query) return 0;
  if (words.some((word) => word.startsWith(query))) return 1;
  return words.some((word) => word.includes(query)) ? 2 : undefined;
}

/**
 * Whom to suggest, best first: beginnings before middles, then people in the thread, then
 * other people, then teams.
 *
 * @param {string} query
 * @param {string[]} here Logins of people in the thread.
 * @param {Mentionable[]} people Everyone in the repository, as far as is known.
 * @param {string} me
 */
export function suggest(query, here, people, me) {
  const known = new Map(people.map((who) => [who.handle.toLowerCase(), who]));
  const places = new Map(here.map((login, i) => [login.toLowerCase(), i]));
  for (const login of here) {
    const key = login.toLowerCase();
    if (!known.has(key))
      known.set(key, { handle: login, name: '', avatar: '', team: false });
  }
  known.delete(me.toLowerCase());
  const wanted = simple(query);
  return [...known]
    .flatMap(([key, who]) => {
      const score = fit(who, wanted);
      if (score === undefined) return [];
      const place = places.get(key) ?? places.size + (who.team ? 1 : 0);
      return [{ who, score, place, here: places.has(key) }];
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.place - b.place ||
        a.who.handle.localeCompare(b.who.handle),
    )
    .slice(0, MOST)
    .map(({ who, here }) => ({ ...who, here }));
}
