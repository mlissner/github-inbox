/**
 * The older comments of the open thread, once you ask for them.
 *
 * @import {Item, ThreadEvent} from './types.js'
 */
import { earlierIn } from './api.js';
import { redraw, state } from './state.js';

/** How many to show at a time. The newest come first, as they lead up to what is shown. */
const STEP = 50;

/**
 * @typedef {object} Loaded
 * @property {Item} item As it was when these were asked for.
 * @property {ThreadEvent[] | undefined} events
 * @property {number} limit
 * @property {boolean} failed
 */

/** Of one thread at a time. @type {Loaded | undefined} */
let loaded;

/** What there is to show so far. @param {Item} item */
export function earlierOf({ id }) {
  const mine = loaded?.item.id === id ? loaded : undefined;
  const events = mine?.events?.slice(-mine.limit);
  const left = (mine?.events?.length ?? 0) - (events?.length ?? 0);
  return { events, left, next: Math.min(left, STEP), failed: Boolean(mine?.failed) };
}

/**
 * Gets them, unless they are here. A thread that changed has a new item, and may leave out
 * others than before. Those from before stay on the screen until the new ones are here.
 *
 * @param {{id: string}} thread
 */
export async function loadEarlier({ id }) {
  const item = state.items.get(id);
  if (!item || loaded?.item === item) return;
  const old = loaded?.item.id === item.id ? loaded : undefined;
  /** @type {Loaded} */
  const mine = {
    item,
    events: old?.events,
    limit: old?.limit ?? STEP,
    failed: false,
  };
  loaded = mine;
  try {
    mine.events = (await earlierIn(item.id)).events;
  } catch (error) {
    console.error(error);
    mine.failed = true;
  }
  if (loaded === mine) redraw();
}

/** @param {Item} item */
export function retryEarlier(item) {
  loaded = undefined;
  loadEarlier(item);
}

export function showMoreEarlier() {
  if (loaded) loaded.limit += STEP;
  redraw();
}
