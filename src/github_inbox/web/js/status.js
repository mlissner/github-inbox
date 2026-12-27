/** The corner that says how fresh the inbox is, the notice above the list, and live times. */
import { $, h } from './dom.js';
import { state } from './state.js';
import { ago, when } from './time.js';

/** @param {string} at */
export const timeAgo = (at) => h('time', { datetime: at, title: when(at) }, ago(at));

export function drawStatus() {
  const { meta, ready, trouble } = state;
  if (ready) $('fresh').textContent = freshness();
  const sync = /** @type {HTMLButtonElement} */ ($('syncnow'));
  sync.disabled = !ready || Boolean(meta.syncing);
  const notice = trouble || meta.warn || '';
  // only when it changes, as a screen reader reads it out each time
  if ($('notice').textContent !== notice) $('notice').textContent = notice;
}

function freshness() {
  const { meta } = state;
  if (meta.syncing) return 'Syncing';
  if (meta.loading) return `Loading details, ${meta.loading} left`;
  return meta.at ? `Updated ${ago(meta.at)}` : 'Not synced yet';
}

/** Brings every "5 min ago" on the page up to date. */
export function refreshTimes() {
  for (const time of document.querySelectorAll('time'))
    time.textContent = ago(time.dateTime);
  drawStatus();
}
