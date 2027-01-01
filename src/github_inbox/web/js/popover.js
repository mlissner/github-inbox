/** The one small menu that can be open: snooze times, or the levels of a rule. */
import { $, elementOf, focusOn, h, named } from './dom.js';

/** The data-focus name of the button it belongs to, to give the focus back. */
let openedBy = '';

export const popoverOpen = () => !$('pop').hidden;

/**
 * @param {string} opener The data-focus name of the button to open beside.
 * @param {string} label
 * @param {import('./dom.js').Children[]} children
 */
export function openPopover(opener, label, ...children) {
  const pop = $('pop');
  const anchor = named(opener);
  if (!anchor) return;
  openedBy = opener;
  pop.setAttribute('aria-label', label);
  pop.replaceChildren(h('div', {}, ...children));
  pop.hidden = false;
  const { left, top, bottom } = anchor.getBoundingClientRect();
  const furthest = innerWidth - pop.offsetWidth - 8;
  const below = bottom + 6;
  const above = Math.max(8, top - pop.offsetHeight - 6);
  const fits = below + pop.offsetHeight <= innerHeight;
  pop.style.left = `${Math.max(8, Math.min(left, furthest))}px`;
  pop.style.top = `${fits ? below : above}px`;
  buttons()[0]?.focus();
}

/** @param {{giveBackFocus?: boolean}} [options] */
export function closePopover({ giveBackFocus = true } = {}) {
  if (!popoverOpen()) return;
  $('pop').hidden = true;
  if (giveBackFocus) focusOn(openedBy);
}

/** @returns {HTMLElement[]} */
const buttons = () => [...$('pop').querySelectorAll('button')];

export function setUpPopover() {
  $('pop').addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    const all = buttons();
    const at = all.findIndex((button) => button.matches(':focus'));
    if (!step || at < 0) return;
    event.preventDefault();
    all[(at + step + all.length) % all.length].focus();
  });
  $('pop').addEventListener('focusout', (event) => {
    const to = elementOf(event.relatedTarget);
    if (to && !$('pop').contains(to)) closePopover({ giveBackFocus: false });
  });
  addEventListener('pointerdown', (event) => {
    if (!elementOf(event.target)?.closest('#pop')) {
      closePopover({ giveBackFocus: false });
    }
  });
}
