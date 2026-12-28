/**
 * Loads the page again when the app has a newer one, which happens after a git pull. It
 * waits until that is no bother, and comes back to the same place.
 */
import { saving } from './api.js';
import { pressing } from './connection.js';
import { $, $as, focusOn } from './dom.js';
import { popoverOpen } from './popover.js';
import { state } from './state.js';

const PLACE = 'github-inbox-place';
/** What of the state is worth keeping. The rest comes from the server. */
const KEPT = /** @type {const} */ ([
  'view',
  'tab',
  'kind',
  'repo',
  'query',
  'openId',
  'readBefore',
  'limit',
  'ruleRepo',
]);
const SCROLLED = ['main', 'thread'];

const build = document.querySelector('meta[name=build]')?.getAttribute('content');
let outOfDate = false;

/** @param {string} newest The version of the page that the server has. */
export function followBuild(newest) {
  if (outOfDate || newest === build) return;
  outOfDate = true;
  renewWhenIdle();
}

function renewWhenIdle() {
  if (busy()) {
    setTimeout(renewWhenIdle, 1000);
    return;
  }
  sessionStorage.setItem(PLACE, JSON.stringify(place()));
  location.reload();
}

/** Whether loading the page again would lose something or get in the way. */
function busy() {
  const field = document.activeElement;
  const writing = field instanceof HTMLTextAreaElement && field.value !== '';
  if (saving() || writing || $('toast').hasChildNodes()) return true;
  if (!document.hasFocus()) return false;
  return (
    pressing() ||
    popoverOpen() ||
    $as('help', HTMLDialogElement).open ||
    Boolean(field?.matches('input, textarea')) ||
    getSelection()?.isCollapsed === false
  );
}

function place() {
  const active = document.activeElement;
  return {
    state: Object.fromEntries(KEPT.map((name) => [name, state[name]])),
    checked: [...state.checked],
    scrolled: SCROLLED.map((id) => $(id).scrollTop),
    focus: (active instanceof HTMLElement && active.dataset.focus) || '',
  };
}

/** Goes back to where the page was before it loaded again. */
export function returnToPlace() {
  const saved = sessionStorage.getItem(PLACE);
  if (!saved) return;
  sessionStorage.removeItem(PLACE); // so that loading it by hand starts afresh
  /** @type {ReturnType<typeof place>} */
  const { state: kept, checked, scrolled, focus } = JSON.parse(saved);
  Object.assign(state, kept);
  state.checked = new Set(checked.filter((id) => state.items.has(id)));
  $as('q', HTMLInputElement).value = state.query;
  // once the page is drawn
  setTimeout(() => {
    if (focus) focusOn(focus);
    SCROLLED.forEach((id, i) => {
      $(id).scrollTop = scrolled[i];
    });
  });
}
