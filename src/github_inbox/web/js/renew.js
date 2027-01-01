/**
 * Loads the page again when the app has a newer one, which happens after a git pull. It
 * waits until that is no bother. history.js then brings back the place you were at.
 */
import { saving } from './api.js';
import { pressing } from './connection.js';
import { $, $as } from './dom.js';
import { popoverOpen } from './popover.js';
import { reacting } from './reactions.js';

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
  location.reload();
}

/** Whether loading the page again would lose something or get in the way. */
function busy() {
  const field = document.activeElement;
  const writing = field instanceof HTMLTextAreaElement && field.value !== '';
  if (saving() || reacting() || writing || $('toast').hasChildNodes()) return true;
  if (!document.hasFocus()) return false;
  return (
    pressing() ||
    popoverOpen() ||
    $as('help', HTMLDialogElement).open ||
    Boolean(field?.matches('input, textarea')) ||
    getSelection()?.isCollapsed === false
  );
}
