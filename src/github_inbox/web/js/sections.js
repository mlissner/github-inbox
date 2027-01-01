/**
 * The sections of the inbox, in the order that you go through them. No page in here.
 *
 * @import {Tab, Thread} from './types.js'
 */

/** @type {[section: Tab | 'all', label: string, about: string][]} */
export const SECTIONS = [
  ['needs', 'Needs you', 'Mentions, reviews and assignments waiting on you'],
  ['yours', 'Your threads', 'Threads you opened, joined or are assigned to'],
  ['watching', 'Watching', 'Everything else in your repositories'],
  ['all', 'All', 'The whole inbox'],
];

/** @param {Tab | 'all'} section */
export const nameOf = (section) =>
  SECTIONS.find(([key]) => key === section)?.[1] ?? section;

/** @param {Thread} thread @param {Tab | 'all'} section */
export const isIn = ({ box, tab }, section) =>
  box === 'inbox' && (section === 'all' || tab === section);

/**
 * Where to go once a section is finished: the next one with something in it, or else All.
 *
 * @param {Tab | 'all'} section
 * @param {Thread[]} threads
 * @returns {Tab | 'all'}
 */
export function sectionAfter(section, threads) {
  const at = SECTIONS.findIndex(([key]) => key === section);
  const later = SECTIONS.slice(at + 1).map(([key]) => key);
  return later.find((key) => threads.some((thread) => isIn(thread, key))) ?? 'all';
}
