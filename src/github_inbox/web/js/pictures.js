/**
 * The images in comments: loading them, and showing one larger.
 *
 * A redraw replaces the elements around an image, but not the image itself. So it doesn't
 * load again, which also matters because the address of an uploaded image works for a few
 * minutes only. When one has expired, the app fetches the thread again to get another.
 */
import { post } from './api.js';
import { $, $as, focusOn, h, link } from './dom.js';
import { expires, nameOf } from './images.js';
import { state } from './state.js';

/** How many images to keep for when you come back to their threads. */
const MOST = 200;
const SIZES = 'github-inbox-image-sizes';
const MOST_SIZES = 500;
/** How long to wait for a new address, and before asking for one again. In ms. */
const PATIENCE = 20e3;

/**
 * @typedef {object} Wanted An image as a comment has it.
 * @property {string} source
 * @property {string} address Where GitHub serves it.
 * @property {string} alt
 * @property {string} title
 * @property {string | null} width
 * @property {string | null} height
 * @property {boolean} linked It is part of a link, so a click follows that.
 *
 * @typedef {object} Picture
 * @property {string} name
 * @property {HTMLImageElement} img
 * @property {string} address The one that `img` has.
 * @property {string} newest The one that GitHub gave last.
 * @property {'loading' | 'shown' | 'waiting' | 'failed'} stage Waiting is for a new address.
 * @property {number} askedAt When a new address was asked for.
 * @property {[place: HTMLElement, wanted: Wanted][]} places Where it is on the page.
 */

/** By name, the one used last at the end. @type {Map<string, Picture>} */
const pictures = new Map();

/** Call this before drawing a thread. @param {boolean} opened Whether it is another one. */
export function startDrawing(opened) {
  for (const [name, picture] of pictures) {
    picture.places = [];
    // coming back to a thread tries again
    if (opened && picture.stage === 'failed') pictures.delete(name);
  }
}

/** @param {string} alt */
export const wordsFor = (alt) => (alt ? `Image: ${alt}` : 'View image');

/**
 * An element that shows an image, or a link to it for as long as that isn't possible.
 *
 * @param {Wanted} wanted
 */
export function picture(wanted) {
  const { address } = wanted;
  const name = nameOf(wanted.source);
  const known = pictures.get(name);
  /** @type {Picture} */
  const found = known ?? {
    name,
    img: h('img'),
    address: '',
    newest: address,
    stage: 'failed',
    askedAt: 0,
    places: [],
  };
  found.newest = address;
  pictures.delete(name);
  pictures.set(name, found);
  const stuck = found.stage === 'failed' || found.stage === 'waiting';
  if (stuck && found.address !== address) load(found);
  const place = h('span', { class: 'picture' });
  found.places.push([place, wanted]);
  fill(found, found.places.length - 1);
  if (!known) forgetOld();
  return place;
}

function forgetOld() {
  for (const [name, { places }] of pictures) {
    if (pictures.size <= MOST) return;
    if (!places.length) pictures.delete(name);
  }
}

/** @param {Picture} picture */
function load(picture) {
  const img = h('img');
  Object.assign(picture, { img, address: picture.newest, stage: 'loading' });
  img.addEventListener('load', () => {
    if (picture.img !== img) return;
    picture.stage = 'shown';
    saveSize(picture.name, [img.naturalWidth, img.naturalHeight]);
  });
  img.addEventListener('error', () => {
    if (picture.img === img) recover(picture);
  });
  img.src = picture.address;
}

/** An image didn't load. @param {Picture} picture */
function recover(picture) {
  const onPage = picture.places.some(([place]) => place.isConnected);
  if (picture.newest !== picture.address) {
    load(picture);
  } else if (
    expires(picture.address) &&
    onPage &&
    Date.now() - picture.askedAt > PATIENCE
  ) {
    picture.stage = 'waiting';
    picture.askedAt = Date.now();
    // the new address comes with the thread, which draws it again
    post('refresh', { id: state.openId, images: true }).catch(() => {});
    setTimeout(() => {
      if (picture.stage !== 'waiting') return;
      picture.stage = 'failed';
      fillAll(picture);
    }, PATIENCE);
  } else {
    picture.stage = 'failed';
  }
  fillAll(picture);
}

/** @param {Picture} picture */
const fillAll = (picture) => {
  for (const at of picture.places.keys()) fill(picture, at);
};

/** Shows the picture in one of its places. @param {Picture} picture @param {number} at */
function fill(picture, at) {
  const [place, wanted] = picture.places[at];
  const { source, alt, title, linked } = wanted;
  if (picture.stage === 'failed' || picture.stage === 'waiting') {
    const words = wordsFor(alt);
    place.replaceChildren(linked ? words : link(source, {}, words));
    // keep the room for one that may still come
    if (picture.stage === 'waiting') reserve(place, picture.name, wanted);
    else place.removeAttribute('style');
    return;
  }
  // an element can only be in one place
  const { img } = picture;
  const shown = at ? h('img', { src: picture.address }) : img;
  shown.alt = alt;
  shown.title = title;
  setSize(shown, picture.name, wanted);
  place.removeAttribute('style');
  if (linked) return place.replaceChildren(shown);
  const focus = `picture:${picture.name}:${at}`;
  place.replaceChildren(
    h(
      'button',
      {
        type: 'button',
        'aria-label': alt ? `Enlarge image: ${alt}` : 'Enlarge image',
        data: { focus },
        onclick: () => enlarge(picture, wanted, focus),
      },
      shown,
    ),
  );
}

/* ---------- sizes, so that the text doesn't move when an image arrives ---------- */

/** @typedef {[width: number, height: number]} Size */

/** Of images that were loaded before, by name. @type {Map<string, Size>} */
const sizes = new Map(JSON.parse(sessionStorage.getItem(SIZES) ?? '[]'));

/** @param {string} name @param {Size} size */
function saveSize(name, size) {
  if (String(sizes.get(name)) === String(size)) return;
  sizes.set(name, size);
  for (const old of [...sizes.keys()].slice(0, -MOST_SIZES)) sizes.delete(old);
  sessionStorage.setItem(SIZES, JSON.stringify([...sizes]));
}

/**
 * The size to show an image at: what the comment says, or its own.
 *
 * @param {HTMLImageElement} img @param {string} name @param {Wanted} wanted
 */
function setSize(img, name, { width, height }) {
  const known = sizes.get(name);
  const own = width || height ? undefined : known;
  /** @type {[string, string | null | undefined][]} */
  const wantedSize = [
    ['width', width ?? own?.[0].toString()],
    ['height', height ?? own?.[1].toString()],
  ];
  for (const [side, value] of wantedSize) {
    if (value) img.setAttribute(side, value);
    else img.removeAttribute(side);
  }
  img.style.aspectRatio = known ? known.join(' / ') : '';
}

/** @param {HTMLElement} place @param {string} name @param {Wanted} wanted */
function reserve(place, name, { width, height }) {
  const pixels = [Number.parseInt(width ?? '', 10), Number.parseInt(height ?? '', 10)];
  const given = pixels.every((side) => side > 0) && !`${width}${height}`.includes('%');
  const [wide, high] = (given ? pixels : sizes.get(name)) ?? [];
  if (!wide || !high) return;
  place.style.width = `${wide}px`;
  place.style.aspectRatio = `${wide} / ${high}`;
}

/* ---------- one image, larger ---------- */

const dialog = () => $as('picture', HTMLDialogElement);
let openedBy = '';

/** @param {Picture} picture @param {Wanted} wanted @param {string} focus */
function enlarge({ address }, { source, alt }, focus) {
  openedBy = focus;
  $('original').replaceChildren(link(source, {}, 'Open original'));
  $('enlarged').replaceChildren(h('img', { src: address, alt }));
  dialog().showModal();
}

export function setUpPictures() {
  dialog().addEventListener('close', () => {
    $('enlarged').replaceChildren();
    focusOn(openedBy); // the button may be a new one by now
  });
  // beside the image
  dialog().addEventListener('click', (event) => {
    if (event.target === dialog()) dialog().close();
  });
}
