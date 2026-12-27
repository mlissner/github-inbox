/**
 * Keeps the page and the server in step: sends what you do, in order, and waits for news.
 *
 * @import {Mark, Rules} from './types.js'
 */
import { changesSince, post, RequestError } from './api.js';
import { redraw, state, takeIn } from './state.js';
import { drawStatus } from './status.js';
import { say } from './toast.js';

let version = 0;
let waiting = new AbortController();

/** How many changes to each thread are on their way. @type {Map<string, number>} */
const unsentMarks = new Map();
let unsentRules = 0;

/** Saves run one after the other, so that a later change can't be overtaken. */
let queue = Promise.resolve();

/** @param {string} path @param {object} body */
export function save(path, body) {
  queue = queue
    .then(() => post(path, body))
    .catch(() => {
      say('That change could not be saved.');
      startOver();
    });
  return queue;
}

/** Asks for everything again, because the page may show something the server never got. */
function startOver() {
  version = 0;
  waiting.abort();
}

/** @param {Record<string, Mark>} changes */
export async function saveMarks(changes) {
  const ids = Object.keys(changes);
  for (const id of ids) unsentMarks.set(id, (unsentMarks.get(id) ?? 0) + 1);
  await save('threads', changes);
  for (const id of ids) {
    const left = /** @type {number} */ (unsentMarks.get(id)) - 1;
    if (left) unsentMarks.set(id, left);
    else unsentMarks.delete(id);
  }
}

/** @param {Partial<Rules>} changes */
export async function saveRules(changes) {
  unsentRules++;
  await save('rules', changes);
  unsentRules--;
}

/** @param {number} ms */
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Asks for changes for as long as the page is open.
 *
 * @param {(layout: {nav?: number, pane?: number}) => void} onFirst Gets the saved column widths.
 */
export async function listen(onFirst) {
  for (;;) {
    waiting = new AbortController();
    try {
      const update = await changesSince(version, waiting.signal);
      await released();
      if (waiting.signal.aborted) continue;
      if (!state.ready) onFirst(update.layout);
      version = update.v;
      const changed = takeIn(update, {
        marks: new Set(unsentMarks.keys()),
        rules: unsentRules > 0,
      });
      if (changed.list) redraw({ details: changed.details });
      else drawStatus();
      // details arrive in quick succession: draw them in batches
      await pause(update.meta.loading ? 800 : 100);
    } catch (error) {
      if (waiting.signal.aborted) continue;
      if (!(error instanceof RequestError || error instanceof TypeError))
        console.error(error);
      const signedOut = error instanceof RequestError && error.signedOut;
      state.trouble = signedOut
        ? 'This page isn’t signed in. Run “github-inbox” in your terminal, which opens it signed in.'
        : 'GitHub inbox has stopped. Start it again from your terminal with “github-inbox”, and this page will reconnect.';
      drawStatus();
      await pause(3000);
    }
  }
}

/* A redraw between pressing and releasing the mouse would swallow the click. */
let pressed = false;
/** @type {(() => void)[]} */
const onRelease = [];
const release = () => {
  pressed = false;
  // after the click event, which follows the release
  setTimeout(() => {
    for (const go of onRelease.splice(0)) go();
  });
};
addEventListener(
  'pointerdown',
  () => {
    pressed = true;
  },
  true,
);
for (const type of ['pointerup', 'pointercancel', 'blur'])
  addEventListener(type, release, true);

/** @returns {Promise<void>} */
const released = () =>
  pressed ? new Promise((go) => onRelease.push(go)) : Promise.resolve();
