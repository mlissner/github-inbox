/**
 * The small label beside a control that the mouse rests on: what it does, and its key.
 *
 * A control takes part by having data-tip, and data-key if there is a shortcut for it.
 * Screen readers don't get these, as each control has a name of its own.
 */
import { $, elementOf, h, named } from './dom.js';
import { keyFor } from './keyboard.js';

const DELAY = 500;
/** Going from one control to the next, you don't wait again. */
const STILL_LOOKING = 300;
const MARGIN = 8;
const GAP = 6;

/** What the mouse is on. @type {HTMLElement | null} */
let over = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
let leftAt = -Infinity;

const isMac = /^(Mac|iP)/.test(navigator.platform);
/** @param {string} key */
const keyName = (key) => key.replace('Ctrl', isMac ? '⌘' : 'Ctrl').replace('+', ' + ');

/** Takes it away until the mouse goes to another control. */
function hide() {
  clearTimeout(timer);
  $('tip').hidePopover();
}

/** Whether you are typing in it. @param {HTMLElement} control */
const inUse = (control) =>
  control === document.activeElement && control.matches('input, textarea');

function show() {
  const control = over;
  if (!control?.isConnected || inUse(control)) return;
  const key = keyFor(control);
  // only an icon needs explaining without a key: the rest would repeat its own words
  if (!key && !control.matches('.icon')) return;
  const tip = $('tip');
  tip.replaceChildren(
    control.dataset.tip ?? '',
    ...(key ? [h('kbd', {}, keyName(key))] : []),
  );
  tip.showPopover(); // above everything else, open dialogs too
  const { left, top, bottom, width } = control.getBoundingClientRect();
  const middle = left + width / 2 - tip.offsetWidth / 2;
  const furthest = innerWidth - tip.offsetWidth - MARGIN;
  const below = bottom + GAP;
  const fits = below + tip.offsetHeight + MARGIN <= innerHeight;
  tip.style.left = `${Math.max(MARGIN, Math.min(middle, furthest))}px`;
  tip.style.top = `${fits ? below : top - tip.offsetHeight - GAP}px`;
}

/** @param {HTMLElement | null} control */
function moveTo(control) {
  if (control === over) return;
  if ($('tip').matches(':popover-open')) leftAt = performance.now();
  hide();
  over = control;
  if (!control) return;
  const wait = performance.now() - leftAt < STILL_LOOKING ? 0 : DELAY;
  timer = setTimeout(show, wait);
}

/** After a redraw, which may have put another element in the place of the control. */
export function followControl() {
  if (!over || over.isConnected) return;
  over = named(over.dataset.focus ?? '');
  if (!over) hide();
  else if ($('tip').matches(':popover-open')) show();
}

export function setUpTooltips() {
  // Not pointerover: that also fires when the page changes under a mouse that lies still,
  // so with every thread you go to with the keyboard.
  addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    /** @type {HTMLElement | null | undefined} */
    const control = elementOf(event.target)?.closest('[data-tip]:not(:disabled)');
    moveTo(control ?? null);
  });
  document.documentElement.addEventListener('pointerleave', () => moveTo(null));
  // not scroll, which a redraw can cause too
  for (const type of ['pointerdown', 'keydown', 'wheel']) {
    addEventListener(type, hide, { capture: true, passive: true });
  }
  for (const type of ['resize', 'blur']) addEventListener(type, hide);
}
