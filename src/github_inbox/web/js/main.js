/** Starts the page: ties its parts together, then asks the server for the inbox. */
import { search } from './actions.js';
import { hasTicket, post } from './api.js';
import { setUpColumns, useWidths } from './columns.js';
import { drawReply, drawUnsent, setUpReply } from './composer.js';
import { listen } from './connection.js';
import { drawDetails } from './details.js';
import { $, $as, elementOf, focusOn, keepFocus } from './dom.js';
import { keepScroll, look, record, startHistory } from './history.js';
import { icon } from './icons.js';
import { setUpKeyboard } from './keyboard.js';
import { savedKind } from './kinds.js';
import { drawList } from './list.js';
import { drawNav } from './nav.js';
import { setUpPictures } from './pictures.js';
import { setUpPopover } from './popover.js';
import { setUpReactions } from './reactions.js';
import { followBuild } from './renew.js';
import { offerUndo } from './replies.js';
import { drawRules } from './rules-page.js';
import { drawWith, redraw, rejudge, state } from './state.js';
import { drawStatus, refreshTimes } from './status.js';
import { drawTabIcon } from './tab-icon.js';
import { say, setUpToast } from './toast.js';
import { followControl, setUpTooltips } from './tooltips.js';

drawWith(({ details = true } = {}) => {
  look();
  keepFocus(() => {
    if (details) drawDetails(); // first, as it notices when the open thread is gone
    drawReply();
    drawUnsent();
    drawNav();
    if (state.view === 'rules') drawRules();
    else drawList();
    $('app').classList.toggle('open', Boolean(state.openId));
    $('app').classList.toggle('menu', state.menuOpen);
    $('menu').setAttribute('aria-expanded', String(state.menuOpen));
  });
  // #top stays in view, and is taller where the sections wrap: don't scroll rows under it
  $('main').style.scrollPaddingTop = `${$('top').offsetHeight + 12}px`;
  keepScroll();
  drawStatus();
  drawTabIcon();
  followControl();
  record();
});

/** @type {ReturnType<typeof setTimeout>} */
let typing;
const box = $as('q', HTMLInputElement);
box.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => search(box.value.trim()), 180);
});

$('syncnow').addEventListener('click', () => {
  state.status.syncing = true;
  drawStatus();
  post('sync').catch(() => say('The sync could not be started.'));
});

function showSearch() {
  clearTimeout(typing);
  box.value = state.query;
}

/** @param {boolean} open */
function toggleMenu(open) {
  state.menuOpen = open;
  redraw({ details: false });
}
$('menu').append(icon('menu'));
$('menu').addEventListener('click', () => toggleMenu(!state.menuOpen));
addEventListener('click', (event) => {
  const inside = elementOf(event.target)?.closest('#nav, #menu');
  if (state.menuOpen && !inside) toggleMenu(false);
});

// Opening a thread with Enter, or where the details cover the list, moves the focus to it.
$('list').addEventListener('click', (event) => {
  const opened = elementOf(event.target)?.closest('.row .body');
  const byKey = event.detail === 0;
  const covered = matchMedia('(max-width: 820px)').matches;
  if (opened && (byKey || covered)) focusOn('details:title');
});

// as a plain link, it would be a step in the history
$('skip').addEventListener('click', (event) => {
  event.preventDefault();
  $('main').focus();
});

// a new link from the terminal, opened in a tab that has the page already
addEventListener('hashchange', () => {
  if (hasTicket()) location.reload();
});

state.kind = savedKind();
setUpColumns();
setUpKeyboard();
setUpPictures();
setUpPopover();
setUpReactions(() => state.openId);
setUpReply();
setUpToast();
setUpTooltips();

// Snoozes end and times grow old while nothing else happens.
setInterval(() => {
  if (!state.ready) return;
  if (rejudge()) redraw({ details: false });
  else {
    refreshTimes();
    drawTabIcon(); // again, if the app had stopped
  }
}, 30e3);

listen((layout) => {
  useWidths(layout);
  startHistory(showSearch);
  offerUndo();
}, followBuild);
