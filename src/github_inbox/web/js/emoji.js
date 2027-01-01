/**
 * Reactions in words and pictures, and what a click makes of them.
 *
 * @import {ReactionContent, ReactionGroup, Reactions} from './types.js'
 */
import { count } from './words.js';

/** All that GitHub allows, in its own order. @type {[content: ReactionContent, emoji: string, name: string][]} */
export const EMOJI = [
  ['THUMBS_UP', '👍', 'thumbs up'],
  ['THUMBS_DOWN', '👎', 'thumbs down'],
  ['LAUGH', '😄', 'laugh'],
  ['HOORAY', '🎉', 'hooray'],
  ['CONFUSED', '😕', 'confused'],
  ['HEART', '❤️', 'heart'],
  ['ROCKET', '🚀', 'rocket'],
  ['EYES', '👀', 'eyes'],
];

/**
 * Who used an emoji: "You, ana-lopez and 3 others".
 *
 * @param {ReactionGroup} group
 * @param {number} [most] How many to name. One more is named rather than called "1 other".
 */
export function whoReacted({ count: all, mine, people }, most = Infinity) {
  const known = mine ? ['You', ...people] : people;
  const names = known.slice(0, all === most + 1 ? all : most);
  const left = all - names.length;
  if (!names.length) return count(left, 'person', 'people');
  if (left > 0) return `${names.join(', ')} and ${count(left, 'other')}`;
  const last = names.at(-1);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${last}` : `${last}`;
}

/**
 * The reactions once yours is added or taken back. Nothing changes if it was already.
 *
 * @param {Reactions} reactions
 * @param {ReactionContent} content
 * @param {boolean} on
 * @returns {Reactions}
 */
export function withMine({ allowed, groups }, content, on) {
  const old = groups.find((group) => group.content === content);
  if (Boolean(old?.mine) === on) return { allowed, groups };
  const all = (old?.count ?? 0) + (on ? 1 : -1);
  const changed = { content, count: all, mine: on, people: old?.people ?? [] };
  const order = EMOJI.map(([each]) => each);
  return {
    allowed,
    groups: [...groups.filter((group) => group !== old), changed]
      .filter((group) => group.count > 0)
      .sort((a, b) => order.indexOf(a.content) - order.indexOf(b.content)),
  };
}
