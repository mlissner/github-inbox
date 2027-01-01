/**
 * Keeps the page and the server in step: sends what you do, in order, and waits for news.
 *
 * @import {Action} from './marks.js'
 * @import {Acted, Layout, Mark, Rules} from './types.js'
 */
import { changesSince, inOrder, post, RequestError } from './api.js';
import { keepsReply } from './replies.js';
import { redraw, rejudge, state, takeIn } from './state.js';
import { drawStatus } from './status.js';
import { say } from './toast.js';

let version = 0;
let waiting = new AbortController();

/** How many changes to each thread are on their way. @type {Map<string, number>} */
const unsentMarks = new Map();
let unsentRules = 0;

/**
 * @template T
 * @param {() => Promise<T>} send
 * @returns {Promise<T | undefined>} The answer, or undefined when it failed.
 */
function enqueue(send) {
  return inOrder(send).catch((error) => {
    console.error(error);
    say('That change could not be saved.');
    startOver();
    return undefined;
  });
}

/** @param {string} path @param {object} body */
export const save = (path, body) => enqueue(() => post(path, body));

/** Asks for everything again, because the page may show something the server never got. */
function startOver() {
  version = 0;
  waiting.abort();
}

/**
 * Sends a change to threads, then takes over what the server made of it.
 *
 * @template {{states: Record<string, Mark>}} T
 * @param {string[]} ids
 * @param {() => Promise<T | undefined>} send
 */
async function saveMarks(ids, send) {
  for (const id of ids) unsentMarks.set(id, (unsentMarks.get(id) ?? 0) + 1);
  const answer = await enqueue(send);
  for (const id of ids) {
    const left = (unsentMarks.get(id) ?? 0) - 1;
    if (left > 0) {
      unsentMarks.set(id, left);
      continue;
    }
    unsentMarks.delete(id);
    const mark = answer?.states[id];
    if (mark) state.marks.set(id, mark);
  }
  if (answer && rejudge()) redraw({ details: false });
  return answer;
}

/**
 * @param {Action} action
 * @param {Record<string, string>} versions The version of each thread that was on screen.
 * @param {string} until For a snooze.
 * @returns {Promise<Acted | undefined>}
 */
export const saveAction = (action, versions, until) =>
  saveMarks(Object.keys(versions), () =>
    post('actions', { action, threads: versions, until }),
  );

/** @param {string[]} ids @param {Promise<Acted | undefined>} acted What to undo. */
export const saveUndo = (ids, acted) =>
  saveMarks(ids, async () => {
    const answer = await acted;
    return answer && post('undo', { undo: answer.undo }); // nothing to undo if it failed
  });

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
 * @param {(layout: Layout) => void} onFirst Runs before the first drawing, with the saved
 *   column widths.
 * @param {(build: string) => void} onNews Gets the version of the page that the server has.
 */
export async function listen(onFirst, onNews) {
  for (;;) {
    waiting = new AbortController();
    try {
      const update = await changesSince(version, waiting.signal);
      await released();
      if (waiting.signal.aborted) continue;
      const first = !state.ready;
      version = update.version;
      const changed = takeIn(update, {
        marks: new Set(unsentMarks.keys()),
        rules: unsentRules > 0,
        reply: (id) => keepsReply(id, update),
      });
      if (first) onFirst(update.layout);
      if (changed.list) redraw({ details: changed.details });
      else drawStatus();
      onNews(update.build);
      // details arrive in quick succession: draw them in batches
      await pause(update.status.loading ? 800 : 100);
    } catch (error) {
      if (waiting.signal.aborted) continue;
      const silent = error instanceof DOMException && error.name === 'TimeoutError';
      if (!(error instanceof RequestError || error instanceof TypeError || silent))
        console.error(error);
      const signedOut = error instanceof RequestError && error.signedOut;
      state.trouble = signedOut
        ? 'This page isn’t signed in. Run “github-inbox” in your terminal, which opens it signed in.'
        : silent
          ? 'GitHub inbox doesn’t answer. Your terminal may say why.'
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

/** Whether a mouse button or finger is down. */
export const pressing = () => pressed;

/** Waits until none is, before a redraw that you didn't ask for. @returns {Promise<void>} */
export const released = () =>
  pressed ? new Promise((go) => onRelease.push(go)) : Promise.resolve();
