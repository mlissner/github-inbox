/**
 * Renders comments. Anyone on GitHub can write one, so this is the one place where
 * someone else's HTML is parsed, and what comes out is only what is listed here.
 * The server's Content-Security-Policy is a second barrier, not a reason to relax this.
 */
import { marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';
import { h, link, webAddress } from './dom.js';

const TAGS =
  'a b blockquote br code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr i img input ' +
  'ins kbd li ol p pre q s samp small span strike strong sub summary sup table tbody ' +
  'td tfoot th thead tr tt ul var';

const ALLOWED = {
  ALLOWED_TAGS: TAGS.split(' '),
  // No class, id, style or data-*: a comment must not dress up as part of the app.
  ALLOWED_ATTR:
    'align alt checked colspan href open rowspan src start title type'.split(' '),
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

/**
 * @param {string} source
 * @param {string} me Your login, to highlight where you are mentioned.
 */
export function markdown(source, me) {
  const box = h('div', { class: 'md' });
  try {
    const html = marked.parse(source, { async: false, gfm: true, breaks: true });
    const content = DOMPurify.sanitize(html, { ...ALLOWED, RETURN_DOM_FRAGMENT: true });
    if (!content) throw new Error('nothing came out of the sanitizer');
    replaceImages(content);
    disableInputs(content);
    fixLinks(content);
    if (me) highlight(content, me);
    box.append(content);
  } catch (error) {
    console.error('Showing a comment as plain text', error);
    box.classList.add('plain');
    box.textContent = source;
  }
  return box;
}

/**
 * Links in place of images. Loading one would tell its host that you read the comment,
 * and images in private repositories need a GitHub login anyway.
 *
 * @param {DocumentFragment} content
 */
function replaceImages(content) {
  for (const image of content.querySelectorAll('img')) {
    const words = image.alt ? `Image: ${image.alt}` : 'View image';
    const linked = image.closest('a');
    image.replaceWith(linked ? words : link(image.getAttribute('src'), {}, words));
  }
}

/** Keeps the boxes of task lists, for looking only. @param {DocumentFragment} content */
function disableInputs(content) {
  for (const input of content.querySelectorAll('input')) {
    if (input.type !== 'checkbox') {
      input.remove();
      continue;
    }
    input.disabled = true;
    input.setAttribute('aria-label', input.checked ? 'Finished' : 'To do');
  }
}

/** @param {DocumentFragment} content */
function fixLinks(content) {
  for (const anchor of content.querySelectorAll('a')) {
    const href = anchor.getAttribute('href') ?? '';
    const url = webAddress(href.startsWith('/') ? `https://github.com${href}` : href);
    if (url)
      anchor.replaceWith(link(url, { title: anchor.title }, ...anchor.childNodes));
    else anchor.replaceWith(...anchor.childNodes);
  }
}

/** @param {DocumentFragment} content @param {string} me */
function highlight(content, me) {
  const name = me.replace(/[^\w-]/g, '');
  const mention = new RegExp(`(?<![\\w/.-])(@${name})(?![\\w-])`, 'i');
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  /** @type {Text[]} */
  const texts = [];
  while (walker.nextNode()) {
    if (walker.currentNode instanceof Text) texts.push(walker.currentNode);
  }
  for (const text of texts) {
    if (text.parentElement?.closest('a, code')) continue;
    const parts = text.data.split(mention); // the odd ones are the mentions
    if (parts.length === 1) continue;
    text.replaceWith(...parts.map((part, i) => (i % 2 ? h('mark', {}, part) : part)));
  }
}
