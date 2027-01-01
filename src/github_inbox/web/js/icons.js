/** The icons: one stroked path each, in a 24 by 24 box. */
const PATHS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  issue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11.5v1',
  pull: 'M6 8.5v7M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 15.5V9a3 3 0 0 0-3-3h-3m2.5-2.5L12 6l2.5 2.5',
  merged:
    'M6 8.5v7M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 10.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 8.5c1 3 4 4.500 9.500 4.500',
  shield:
    'M12 3l7.500 3v5.500c0 4.500-3 8-7.500 9.500-4.500-1.500-7.500-5-7.500-9.500V6zM12 8.500v4M12 15.800v.1',
  failed: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 9l6 6M15 9l-6 6',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.500V12l3 2',
  mute: 'M6 9.500a6 6 0 0 1 9.500-4.900M18 10c0 5 2 6 2 6H9M4 16s2-1 2-6M10 20h4M4 4l16 16',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  close: 'M6 6l12 12M18 6L6 18',
  inbox: 'M4 13l2.500-8h11L20 13v6H4zM4 13h5l1 2.500h4l1-2.500h5',
  filter: 'M4 6h16M7 12h10M10 18h4',
  sliders: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 5.500v5M9 13.500v5',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  smile:
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8.500 14a4.200 4.200 0 0 0 7 0M9 9.500v.1M15 9.500v.1',
  undo: 'M4 9h10a5 5 0 0 1 0 10H9M8 5L4 9l4 4',
};
/** @typedef {keyof typeof PATHS} IconName */

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Decoration only: the words beside it, or its button's label, say what it means.
 *
 * @param {IconName} name
 * @param {string} [className]
 */
export function icon(name, className = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
