/** Pictures of people. A name always stands beside one. */
import { h } from './dom.js';
import { state } from './state.js';

const PICTURES = 'https://avatars.githubusercontent.com/';

/**
 * @param {string} who
 * @param {boolean} [large]
 * @param {string} [picture] Its address, for someone who may not be in any thread.
 */
export function face(who, large = false, picture = state.pictures.get(who)) {
  const className = large ? 'av lg' : 'av';
  if (picture?.startsWith(PICTURES)) {
    const src = new URL(picture);
    src.searchParams.set('s', '64');
    return h('img', { class: className, src: src.href, alt: '' });
  }
  const initials = who.replace(/\W/g, '').slice(0, 2).toUpperCase() || '?';
  const badge = h('span', { class: className, 'aria-hidden': true }, initials);
  let hue = 0;
  for (const letter of who) hue = (hue * 31 + letter.charCodeAt(0)) % 360;
  badge.style.background = `hsl(${hue} 45% 72%)`;
  return badge;
}
