/** Small helpers for building the page. */

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
export const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * @typedef {string | number | Node | null | undefined | false} Child
 * @typedef {Child | Child[]} Children
 */

/**
 * Makes an element. Text is always added as text, so nothing here can turn into HTML.
 *
 * `onclick` and the like take a function, `data` an object for data-* attributes, and
 * a prop that is null, undefined or false is left out.
 *
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Record<string, any>} [props]
 * @param {Children[]} children
 * @returns {HTMLElementTagNameMap[T]}
 */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'data') Object.assign(element.dataset, value);
    else element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...present(children));
  return element;
}

/** @param {Children[]} children */
export const present = (children) =>
  children
    .flat()
    .filter((child) => child != null && child !== false && child !== '')
    .map((child) =>
      typeof child === 'number' ? String(child) : /** @type {string | Node} */ (child),
    );

/** An address that is safe to link to, or null. @param {unknown} url */
export const webAddress = (url) =>
  typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;

/**
 * A link that opens in a new tab, or only its text when the address isn't a web address.
 *
 * @param {unknown} url
 * @param {Record<string, any>} props
 * @param {Children[]} children
 */
export function link(url, props, ...children) {
  const href = webAddress(url);
  return href
    ? h(
        'a',
        { ...props, href, target: '_blank', rel: 'noopener noreferrer' },
        ...children,
      )
    : h('span', props, ...children);
}

/* ---------- focus ---------- */

/**
 * Redraws part of the page and leaves the keyboard focus where it was, although the
 * elements are new. An element takes part by having a data-focus name. When the
 * focused row is gone, the row that took its place gets the focus.
 *
 * @param {() => void} draw
 */
export function keepFocus(draw) {
  const active = document.activeElement;
  const name = active instanceof HTMLElement ? active.dataset.focus : undefined;
  const row = active?.closest('.row');
  const place = row ? rows().indexOf(row) : -1;
  draw();
  if (!name || document.activeElement === active) return;
  if (focusOn(name) || !row) return;
  const left = rows();
  left[Math.min(place, left.length - 1)]?.querySelector('button')?.focus();
}

const rows = () => [...document.querySelectorAll('.row')];

/** @param {string} name @returns {boolean} Whether there was such an element. */
export function focusOn(name) {
  /** @type {HTMLElement | null} */
  const element = document.querySelector(`[data-focus="${CSS.escape(name)}"]`);
  // a row shows its buttons only while it has the focus
  element?.closest('.row')?.querySelector('button')?.focus({ preventScroll: true });
  element?.focus({ preventScroll: true });
  return Boolean(element) && document.activeElement === element;
}
