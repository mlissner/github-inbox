/** The corner that says how fresh the inbox is, the notice above the list, and live times. */
import { $, $as, h } from './dom.js';
import { state } from './state.js';
import { ago, when } from './time.js';

/** @param {string} at */
export const timeAgo = (at) => h('time', { datetime: at, title: when(at) }, ago(at));

export function drawStatus() {
  const { status, ready, trouble } = state;
  if (ready) $('fresh').textContent = freshness();
  const sync = $as('syncnow', HTMLButtonElement);
  sync.disabled = !ready || Boolean(status.syncing);
  const notice = trouble || status.warning || status.notice;
  // only when it changes, as a screen reader reads it out each time
  if ($('notice').textContent !== notice) $('notice').textContent = notice;
}

function freshness() {
  const { status } = state;
  if (status.syncing) return 'Syncing';
  if (status.loading) return `Loading details, ${status.loading} left`;
  return status.synced_at ? `Updated ${ago(status.synced_at)}` : 'Not synced yet';
}

/** Brings every "5 min ago" on the page up to date. */
export function refreshTimes() {
  for (const time of document.querySelectorAll('time'))
    time.textContent = ago(time.dateTime);
  drawStatus();
}
