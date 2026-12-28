/**
 * The list of people and teams that opens above the reply box when you type an @.
 *
 * The focus stays in the box, so the keys are handled there, and the box names the chosen
 * option for screen readers.
 *
 * @import {Mentionable} from './types.js'
 * @import {Unfinished} from './mentions.js'
 */
import { peopleIn } from './api.js';
import { h } from './dom.js';
import { mentionAt, peopleHere, suggest } from './mentions.js';
import { face } from './people.js';
import { state, threadOf } from './state.js';

/** How long the page keeps a repository's people, or waits after a failure. In ms. */
const KEEP = 3600e3;
const RETRY_AFTER = 60e3;

/** @typedef {{people: Mentionable[], stage: 'loading' | 'loaded' | 'failed', until: number}} Loaded */

/** By repository. @type {Map<string, Loaded>} */
const loaded = new Map();

/** @typedef {ReturnType<typeof suggest>[number]} Option */

const options = h('ul', {
  id: 'mentions',
  role: 'listbox',
  'aria-label': 'People and teams',
});
const note = h('p', { class: 'note', role: 'status' });
const list = h('div', { class: 'mentions', hidden: true }, options, note);

/** @type {HTMLTextAreaElement} */
let box;
/** The mention that the list is for. @type {Unfinished | undefined} */
let mention;
/** @type {Option[]} */
let offered = [];
let chosen = 0;
/** Where the mention is that you closed the list for. */
let dismissed = -1;

/** @param {string} repo */
function peopleOf(repo) {
  const old = loaded.get(repo);
  if (old && (old.stage === 'loading' || Date.now() < old.until)) return old;
  /** @type {Loaded} */
  const mine = { people: old?.people ?? [], stage: 'loading', until: 0 };
  loaded.set(repo, mine);
  peopleIn(repo)
    .then(({ people }) => {
      Object.assign(mine, { people, stage: 'loaded', until: Date.now() + KEEP });
    })
    .catch((error) => {
      console.error(error);
      Object.assign(mine, { stage: 'failed', until: Date.now() + RETRY_AFTER });
    })
    .then(() => {
      if (mention) update();
    });
  return mine;
}

export function closeSuggestions() {
  if (!mention) return;
  mention = undefined;
  offered = [];
  list.hidden = true;
  box.removeAttribute('aria-activedescendant');
}

/** Opens, changes or closes the list, going by where the cursor is. */
function update() {
  const item = threadOf(state.openId)?.item;
  const ready =
    item &&
    !box.readOnly &&
    box === document.activeElement &&
    box.selectionStart === box.selectionEnd;
  const now = ready ? mentionAt(box.value, box.selectionStart) : undefined;
  if (now?.start !== dismissed) dismissed = -1;
  if (!item || !now || now.start === dismissed) return closeSuggestions();

  const { people, stage } = peopleOf(item.repo);
  const { login } = state.status;
  const same = mention?.start === now.start && mention.query === now.query;
  // more people may have arrived: stay with the one you had chosen
  const before = same ? offered[chosen]?.handle : undefined;
  offered = suggest(now.query, peopleHere(item, login), people, login);
  chosen = Math.max(
    0,
    offered.findIndex(({ handle }) => handle === before),
  );
  if (!offered.length && stage !== 'loading') return closeSuggestions();
  mention = now;
  const words = {
    loading: 'Loading the people in this repository…',
    failed: 'Only people in this thread: the others could not be loaded.',
    loaded: '',
  }[stage];
  if (note.textContent !== words) note.textContent = words;
  draw();
}

function draw() {
  options.replaceChildren(...offered.map(option));
  options.hidden = !offered.length;
  list.hidden = false;
  if (!offered.length) return box.removeAttribute('aria-activedescendant');
  box.setAttribute('aria-activedescendant', `mention-${chosen}`);
  options.children[chosen].scrollIntoView({ block: 'nearest' });
}

/** @param {Option} who @param {number} i */
function option(who, i) {
  const { handle, name, avatar, team, here } = who;
  return h(
    'li',
    {
      id: `mention-${i}`,
      role: 'option',
      'aria-selected': String(i === chosen),
      onclick: () => insert(who),
    },
    face(handle, false, avatar || undefined),
    h('b', {}, h('bdi', {}, name || handle)),
    name && h('span', {}, `@${handle}`),
    (team || here) && h('small', {}, team ? 'Team' : 'In this thread'),
  );
}

/** @param {Option} who */
function insert({ handle }) {
  if (!mention) return;
  const { start, end } = mention;
  const text = `@${handle} `;
  const to = box.value[end] === ' ' ? end + 1 : end;
  box.focus({ preventScroll: true });
  box.setSelectionRange(start, to);
  // unlike setting the value, this lets the browser's own undo take it back
  if (!document.execCommand('insertText', false, text)) {
    box.setRangeText(text, start, to, 'end');
    box.dispatchEvent(new Event('input'));
  }
  closeSuggestions();
}

/** @param {KeyboardEvent} event */
function onKey(event) {
  if (!mention || event.isComposing) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (event.key === 'Escape') {
    dismissed = mention.start;
    closeSuggestions();
    event.stopPropagation(); // it would also leave the box
  } else if (!offered.length) {
    return;
  } else if (step) {
    chosen = (chosen + step + offered.length) % offered.length;
    draw();
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    insert(offered[chosen]);
  } else {
    return;
  }
  event.preventDefault();
}

/** @param {HTMLTextAreaElement} area @returns The list, to put beside the box. */
export function setUpSuggestions(area) {
  box = area;
  box.setAttribute('aria-autocomplete', 'list');
  box.setAttribute('aria-controls', options.id);
  box.addEventListener('keydown', onKey);
  box.addEventListener('input', update);
  // the cursor may have moved
  box.addEventListener('keyup', (event) => {
    if (/^(Arrow(Left|Right)|Home|End)$/.test(event.key)) update();
  });
  box.addEventListener('click', update);
  box.addEventListener('blur', closeSuggestions);
  // a click in the list leaves the focus in the box
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  list.addEventListener('mousedown', (event) => event.preventDefault());
  return list;
}
