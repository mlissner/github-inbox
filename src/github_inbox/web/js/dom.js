/** Small helpers for building the page. */

/**
 * An element of index.html, which must be there.
 *
 * @param {string} id
 * @returns {HTMLElement}
 */
export const $ = (id) => $as(id, HTMLElement);

/**
 * The same, for one kind of element.
 *
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
export function $as(id, type) {
  const element = document.getElementById(id);
  if (element instanceof type) return element;
  throw new Error(`index.html has no ${type.name} called ${id}`);
}

/** The element an event is about, or undefined. @param {EventTarget | null} target */
export const elementOf = (target) => (target instanceof Element ? target : undefined);

/**
 * Finds a button or the like by its data-focus name.
 *
 * @param {string} name
 * @returns {HTMLElement | null}
 */
export const named = (name) =>
  document.querySelector(`[data-focus="${CSS.escape(name)}"]`);

/**
 * @typedef {string | number | Node | null | undefined | false} Child
 * @typedef {Child | Child[]} Children
 *
 * @typedef {string | number | boolean | null | undefined} Attribute
 * @typedef {(event: MouseEvent) => void} OnClick
 * @typedef {(event: Event) => void} OnChange
 * @typedef {(event: SubmitEvent) => void} OnSubmit
 *
 * @typedef {object} Special Everything else in Props is an attribute.
 * @property {OnClick} [onclick]
 * @property {OnChange} [onchange]
 * @property {OnSubmit} [onsubmit]
 * @property {Record<string, string>} [data] The data-* attributes.
 *
 * @typedef {Special & {[name: string]: Attribute | OnClick | OnChange | OnSubmit | Record<string, string>}} Props
 */

/**
 * Makes an element. Text is always added as text, so nothing here can turn into HTML.
 * An attribute that is null, undefined or false is left out.
 *
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Props} [props]
 * @param {Children[]} children
 * @returns {HTMLElementTagNameMap[T]}
 */
export function h(tag, props = {}, ...children) {
  const made = document.createElement(tag);
  /** @type {HTMLElement} */
  const element = made;
  const { onclick, onchange, onsubmit, data, ...attributes } = props;
  if (onclick) element.addEventListener('click', onclick);
  if (onchange) element.addEventListener('change', onchange);
  if (onsubmit) element.addEventListener('submit', onsubmit);
  Object.assign(element.dataset, data);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === true) element.setAttribute(name, '');
    else if (typeof value === 'string' || typeof value === 'number') {
      element.setAttribute(name, String(value));
    }
  }
  element.append(...present(children));
  return made;
}

/**
 * Leaves out what isn't there.
 *
 * @param {Children[]} children
 * @returns {(string | Node)[]}
 */
export const present = (children) =>
  children.flat().flatMap((child) => {
    if (child == null || child === false || child === '') return [];
    return typeof child === 'number' ? String(child) : child;
  });

/** An address that is safe to link to, or null. @param {unknown} url */
export const webAddress = (url) =>
  typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;

/**
 * A link that opens in a new tab, or only its text when the address isn't a web address.
 *
 * @param {unknown} url
 * @param {Props} props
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
  const element = named(name);
  // a row shows its buttons only while it has the focus
  element?.closest('.row')?.querySelector('button')?.focus({ preventScroll: true });
  element?.focus({ preventScroll: true });
  return Boolean(element) && document.activeElement === element;
}
