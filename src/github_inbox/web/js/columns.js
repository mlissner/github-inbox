/**
 * The two dividers. The sidebar's width is in pixels; the details take a share, in
 * percent, of the space beside the sidebar.
 *
 * @typedef {'sidebar' | 'details'} Column
 */
import { save } from './connection.js';
import { $ } from './dom.js';

/** @type {Record<Column, number>} */
const USUAL = { sidebar: 232, details: 58 };
/** @type {Column[]} */
const COLUMNS = ['sidebar', 'details'];

/** What you chose; 0 for the usual width. @type {Record<Column, number>} */
const chosen = { sidebar: 0, details: 0 };

function space() {
  const { left } = $('main').getBoundingClientRect();
  return { left, width: innerWidth - left };
}

/** Leaves room for the other columns. @param {Column} column @returns {[least: number, most: number]} */
function limits(column) {
  if (column === 'sidebar') return [170, Math.min(480, Math.floor(innerWidth * 0.4))];
  const { width } = space();
  const least = Math.ceil((340 / width) * 100);
  const most = Math.floor(100 - (300 / width) * 100);
  return [Math.min(50, least), Math.max(50, most)];
}

/** @param {Column} column @param {number} to 0 for the usual width. */
function resize(column, to) {
  const [least, most] = limits(column);
  chosen[column] = to && Math.round(Math.min(most, Math.max(least, to)) * 10) / 10;
  layOut();
}

function layOut() {
  const { style } = $('app');
  /** @param {string} name @param {string | 0} value */
  const set = (name, value) =>
    value ? style.setProperty(name, value) : style.removeProperty(name);
  set('--nav', chosen.sidebar && `${chosen.sidebar}px`);
  set('--pane', chosen.details && `${chosen.details}fr`);
  set('--list', chosen.details && `${100 - chosen.details}fr`);
  for (const column of COLUMNS) {
    const [least, most] = limits(column);
    const divider = $(`${column}size`);
    divider.setAttribute('aria-valuemin', String(least));
    divider.setAttribute('aria-valuemax', String(most));
    divider.setAttribute(
      'aria-valuenow',
      String(Math.round(chosen[column] || USUAL[column])),
    );
  }
}

/** @param {import('./types.js').Layout} widths */
export function useWidths({ sidebar = 0, details = 0 }) {
  Object.assign(chosen, { sidebar, details });
  layOut();
}

export function setUpColumns() {
  for (const column of COLUMNS) {
    const divider = $(`${column}size`);
    const keep = () => save('layout', { [column]: chosen[column] });
    divider.addEventListener('pointerdown', (event) => {
      if (event.button === 0) drag(column, divider, event, keep);
    });
    divider.addEventListener('dblclick', () => {
      resize(column, 0);
      keep();
    });
    divider.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      // the details are to the right of their divider, so they grow as it moves left
      const change = column === 'sidebar' ? step * 16 : step * -2;
      resize(column, current(column) + change);
      keep();
    });
  }
  addEventListener('resize', layOut);
  layOut();
}

/** @param {Column} column */
const current = (column) =>
  column === 'sidebar'
    ? $('nav').offsetWidth
    : ($('pane').offsetWidth / space().width) * 100;

/**
 * @param {Column} column
 * @param {HTMLElement} divider
 * @param {PointerEvent} start
 * @param {() => void} keep
 */
function drag(column, divider, start, keep) {
  let moved = false;
  /** @param {PointerEvent} event */
  const move = (event) => {
    if (!moved && Math.abs(event.clientX - start.clientX) < 3) return;
    moved = true;
    const { left, width } = space();
    const share = (1 - (event.clientX - left) / width) * 100;
    resize(column, column === 'sidebar' ? event.clientX : share);
  };
  const stop = () => {
    divider.classList.remove('on');
    document.body.classList.remove('sizing');
    divider.removeEventListener('pointermove', move);
    if (moved) keep();
  };
  divider.setPointerCapture(start.pointerId);
  divider.classList.add('on');
  document.body.classList.add('sizing');
  divider.addEventListener('pointermove', move);
  divider.addEventListener('lostpointercapture', stop, { once: true });
}
