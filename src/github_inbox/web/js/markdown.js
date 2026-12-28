/**
 * Renders comments. Anyone on GitHub can write one, so this is the one place where
 * someone else's HTML is parsed, and what comes out is only what is listed here.
 * The server's Content-Security-Policy is a second barrier, not a reason to relax this.
 *
 * @import {Image, Reference} from './types.js'
 */
import { marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';
import { h, link, webAddress } from './dom.js';
import { imageAt, isForLight } from './images.js';
import { picture, wordsFor } from './pictures.js';
import { REFERENCE, referenceAt, referenceTo } from './references.js';

const TAGS =
  'a b blockquote br code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr i img input ' +
  'ins kbd li ol p pre q s samp small span strike strong sub summary sup table tbody ' +
  'source td tfoot th thead tr tt ul var video';

const ALLOWED = {
  ALLOWED_TAGS: TAGS.split(' '),
  // No class, id, style or data-*: a comment must not dress up as part of the app.
  ALLOWED_ATTR:
    'align alt checked colspan height href open rowspan src start title type width'.split(
      ' ',
    ),
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

/**
 * @param {string} source
 * @param {string} me Your login, to highlight where you are mentioned.
 * @param {string} owner Of the repository. Only its teams can be mentioned there.
 * @param {Reference[]} [references] What GitHub found in this text.
 * @param {Image[]} [images] Where GitHub serves the images in it.
 */
export function markdown(source, me, owner, references = [], images = []) {
  const box = h('div', { class: 'md' });
  try {
    const html = marked.parse(source, { async: false, gfm: true, breaks: true });
    const content = DOMPurify.sanitize(html, { ...ALLOWED, RETURN_DOM_FRAGMENT: true });
    if (!content) throw new Error('nothing came out of the sanitizer');
    disableInputs(content);
    fixLinks(content, references);
    linkVideos(content);
    const pictures = takeImages(content, images);
    replaceWords(content, REFERENCE, ([words]) => {
      const found = referenceAt(words, references);
      return found && link(found.url, { class: kindOf(found) }, found.text);
    });
    replaceWords(content, MENTION, ([words, name, team]) =>
      mention(words, name, team, me, owner),
    );
    box.append(content);
    for (const [place, wanted] of pictures) place.replaceWith(picture(wanted));
  } catch (error) {
    console.error('Showing a comment as plain text', error);
    box.classList.add('plain');
    box.textContent = source;
  }
  return box;
}

/**
 * Takes out the images. For those that GitHub serves, it gives what to show and where, to
 * be put there once the comment is part of the page: until then, nothing in it can load.
 * For others it leaves a link, as loading one would tell its host that you read the
 * comment.
 *
 * @param {DocumentFragment} content
 * @param {Image[]} images
 */
function takeImages(content, images) {
  /** @type {[HTMLElement, import('./pictures.js').Wanted][]} */
  const taken = [];
  for (const image of content.querySelectorAll('img')) {
    const source = image.getAttribute('src') ?? '';
    const address = imageAt(source, images);
    const linked = Boolean(image.closest('a'));
    const words = wordsFor(image.alt);
    if (isForLight(source)) {
      image.remove(); // a twin for dark pages stands beside it
    } else if (address) {
      const place = h('span');
      image.replaceWith(place);
      const { alt, title } = image;
      const width = image.getAttribute('width');
      const height = image.getAttribute('height');
      taken.push([place, { source, address, alt, title, width, height, linked }]);
    } else {
      image.replaceWith(linked ? words : link(source, {}, words));
    }
  }
  return taken;
}

/** Links in place of videos. @param {DocumentFragment} content */
function linkVideos(content) {
  for (const video of content.querySelectorAll('video')) {
    const from = video.hasAttribute('src') ? video : video.querySelector('source');
    video.replaceWith(link(from?.getAttribute('src'), {}, 'View video'));
  }
  for (const source of content.querySelectorAll('source')) source.remove();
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

/**
 * Makes links safe, and shortens the addresses that GitHub shortens.
 *
 * @param {DocumentFragment} content @param {Reference[]} references
 */
function fixLinks(content, references) {
  for (const anchor of content.querySelectorAll('a')) {
    const href = anchor.getAttribute('href') ?? '';
    const url = webAddress(href.startsWith('/') ? `https://github.com${href}` : href);
    const bare = anchor.textContent === href;
    const found = bare ? referenceTo(href, references) : undefined;
    if (found) anchor.replaceWith(link(url, { class: kindOf(found) }, found.text));
    else if (url)
      anchor.replaceWith(link(url, { title: anchor.title }, ...anchor.childNodes));
    else anchor.replaceWith(...anchor.childNodes);
  }
}

/** The class for a link to it. @param {Reference} reference */
const kindOf = ({ url }) => (/\/(commits?|compare)\//.test(url) ? 'commit' : 'issue');

const MENTION = /(?<![\w/.@-])@([a-z\d][\w-]*)(?:\/([\w-]+))?(?![\w/-])/gi;

/**
 * Puts elements in the place of words, but not in code or links.
 *
 * @param {DocumentFragment} content
 * @param {RegExp} pattern
 * @param {(found: RegExpExecArray) => Node | undefined} replace Undefined leaves the words.
 */
function replaceWords(content, pattern, replace) {
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  /** @type {Text[]} */
  const texts = [];
  while (walker.nextNode()) {
    if (walker.currentNode instanceof Text) texts.push(walker.currentNode);
  }
  for (const text of texts) {
    if (text.parentElement?.closest('a, code, pre, tt')) continue;
    /** @type {(string | Node)[]} */
    const parts = [];
    let from = 0;
    for (const found of text.data.matchAll(pattern)) {
      const shown = replace(found);
      if (!shown) continue;
      parts.push(text.data.slice(from, found.index), shown);
      from = found.index + found[0].length;
    }
    if (parts.length) text.replaceWith(...parts, text.data.slice(from));
  }
}

/**
 * Marks where you are mentioned, and links other people and teams as GitHub does.
 *
 * @param {string} words @param {string} name @param {string | undefined} team
 * @param {string} me @param {string} owner
 */
function mention(words, name, team, me, owner) {
  /** @param {string} other */
  const is = (other) => name.toLowerCase() === other.toLowerCase();
  if (!team && is(me)) return h('mark', {}, words);
  if (team && !is(owner)) return undefined; // more likely a package, as in @types/node
  const path = team ? `orgs/${name}/teams/${team}` : name;
  return link(`https://github.com/${path}`, { class: 'mention' }, words);
}
