/**
 * Finds the images of a text among those that GitHub shows for it.
 *
 * @import {Image} from './types.js'
 */

const UPLOADS = /^(github\.com|(private-)?user-images\.githubusercontent\.com)$/;
const ID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i;

/**
 * What identifies an image. An uploaded one has several addresses, which share an id.
 * '' if this is no address.
 *
 * @param {string} address
 */
export function nameOf(address) {
  if (!URL.canParse(address)) return '';
  const url = new URL(address);
  const id = UPLOADS.test(url.host) && url.pathname.match(ID);
  if (id) return id[0].toLowerCase();
  url.hash = '';
  return url.href;
}

/**
 * Where GitHub serves an image, if it does.
 *
 * @param {string} source As in the text.
 * @param {Image[]} images
 */
export function imageAt(source, images) {
  const name = nameOf(source);
  return name ? images.find((image) => nameOf(image.source) === name)?.address : '';
}

/** Whether an address stops working after a few minutes. @param {string} address */
export const expires = (address) =>
  address.startsWith('https://private-user-images.githubusercontent.com/');

/** Whether an image is only for pages with a light background. @param {string} source */
export const isForLight = (source) => source.endsWith('#gh-light-mode-only');
