/** The one small menu that can be open: snooze times, or the levels of a rule. */
import { $, focusOn, h } from './dom.js';

/** The data-focus name of the button it belongs to, to give the focus back. */
let opener = '';

export const popoverOpen = () => !$('pop').hidden;

/**
 * @param {HTMLElement} anchor The element to open beside.
 * @param {string} label
 * @param {import('./dom.js').Children[]} children
 */
export function openPopover(anchor, label, ...children) {
  const pop = $('pop');
  opener = anchor.dataset.focus ?? '';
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
  if (giveBackFocus && opener) focusOn(opener);
}

/** @returns {HTMLElement[]} */
const buttons = () => [...$('pop').querySelectorAll('button')];

export function setUpPopover() {
  $('pop').addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const all = buttons();
    const at = all.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (!step || at < 0) return;
    event.preventDefault();
    all[(at + step + all.length) % all.length].focus();
  });
  $('pop').addEventListener('focusout', (event) => {
    const to = /** @type {Node | null} */ (event.relatedTarget);
    if (to && !$('pop').contains(to)) closePopover({ giveBackFocus: false });
  });
  addEventListener('pointerdown', (event) => {
    if (!$('pop').contains(/** @type {Node} */ (event.target))) {
      closePopover({ giveBackFocus: false });
    }
  });
}
