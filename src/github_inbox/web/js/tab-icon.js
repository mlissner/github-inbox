/** The count on the tab's icon: unread threads in "Needs you", whatever the list shows. */
import { $as } from './dom.js';
import { needingYou, state } from './state.js';

/** badge.py draws an icon for each count up to here. This one says 99+. */
const MOST = 100;

let wanted = '';

export async function drawTabIcon() {
  if (!state.ready) return;
  const count = Math.min(needingYou(), MOST);
  const address = count ? `icon-${count}.svg` : 'icon.svg';
  if (wanted === address) return;
  wanted = address;
  // A browser may drop the icon if it can't load the next one, as when the app has
  // stopped. So make sure that it can, and otherwise try again at the next drawing.
  const found = await fetch(address).then(
    (response) => response.ok,
    () => false,
  );
  if (wanted !== address) return; // it changed again in the meantime
  if (found) $as('icon', HTMLLinkElement).href = address;
  else wanted = '';
}
