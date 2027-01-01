/**
 * The line below a text with its reactions, and the menu to add one.
 *
 * @import {ReactionGroup} from './types.js'
 */
import { focusOn, h, named } from './dom.js';
import { EMOJI, whoReacted } from './emoji.js';
import { icon } from './icons.js';
import { closePopover, openPopover } from './popover.js';
import { reactionsTo, toggleReaction } from './reactions.js';

/** How many people to name beside an emoji. The menu names the rest. */
const NAMED = 2;

/**
 * It is there before the reactions are, so that the text below doesn't move.
 *
 * @param {string} id The thread.
 * @param {string | undefined} text The node_id of what it is about.
 * @param {string} about What that is, for screen readers.
 */
export function reactionRow(id, text, about) {
  if (!text) return null;
  const { allowed, groups } = reactionsTo(text);
  const opener = `react:${text}`;
  return h(
    'div',
    {
      class: 'reactions',
      role: 'group',
      'aria-label': `Reactions to ${about}`,
      hidden: !allowed && !groups.length,
      data: { text },
    },
    groups.map((group) => chip(id, text, group, allowed)),
    allowed &&
      h(
        'button',
        {
          class: 'add',
          title: 'React',
          'aria-label': `React to ${about}`,
          'aria-haspopup': 'dialog',
          data: { focus: opener },
          onclick: () => openReactions(opener, id, text),
        },
        icon('smile'),
      ),
  );
}

/** One emoji and who used it. @param {string} id @param {string} text @param {ReactionGroup} group @param {boolean} allowed */
function chip(id, text, group, allowed) {
  const [content, emoji, name] = known(group);
  const focus = `react:${text}:${content}`;
  const onclick = () => {
    toggleReaction(id, text, content);
    if (!named(focus)) focusOn(`react:${text}`); // you were the only one
  };
  return h(
    'button',
    {
      disabled: !allowed,
      title: `${whoReacted(group)} reacted with ${name}`,
      'aria-label': `${name}: ${whoReacted(group, NAMED)}`,
      'aria-pressed': String(group.mine),
      data: { focus },
      onclick,
    },
    h('span', { class: 'emoji' }, emoji),
    h('span', { class: 'who' }, whoReacted(group, NAMED)),
  );
}

/** @param {ReactionGroup} group */
const known = ({ content }) => EMOJI.find(([each]) => each === content) ?? EMOJI[0];

/** All emoji, and everyone who reacted if the line leaves some out. @param {string} opener @param {string} id @param {string} text */
function openReactions(opener, id, text) {
  const { groups } = reactionsTo(text);
  const mine = groups.filter((group) => group.mine).map((group) => group.content);
  const shortened = groups.some(
    (group) => whoReacted(group) !== whoReacted(group, NAMED),
  );
  openPopover(
    opener,
    'React',
    h(
      'div',
      { class: 'palette' },
      EMOJI.map(([content, emoji, name]) =>
        h(
          'button',
          {
            class: 'emoji',
            title: name,
            'aria-label': name,
            'aria-pressed': String(mine.includes(content)),
            onclick: () => {
              closePopover();
              toggleReaction(id, text, content);
            },
          },
          emoji,
        ),
      ),
    ),
    shortened &&
      h(
        'ul',
        { class: 'everyone' },
        groups.map((group) =>
          h(
            'li',
            {},
            h('span', { class: 'emoji' }, known(group)[1]),
            h('span', {}, whoReacted(group)),
          ),
        ),
      ),
  );
}
