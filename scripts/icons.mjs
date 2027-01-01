// Draws the tab's icons with a count, once, for the app to serve as they are: npm run icons
// With --check, only reports whether the files match what this draws.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const TO = new URL('../src/github_inbox/web/icons/', import.meta.url);
const MOST = 99; // above this, needs-more.svg says 99+

/**
 * Figtree ExtraBold, from https://github.com/erikdkennedy/figtree, in units that count up
 * from the baseline. The box is what the shape covers: left, bottom, right, top.
 *
 * @type {Record<string, {box: number[], path: string}>}
 */
// biome-ignore format: one line each
const SHAPES = {
  '0': { box: [30, -12, 622, 712], path: 'M325 -12Q239 -12 172 34Q105 81 68 162Q30 244 30 350Q30 456 68 538Q105 619 171 666Q238 712 324 712Q411 712 478 666Q545 619 583 538Q622 456 622 350Q622 244 584 162Q546 81 479 34Q412 -12 325 -12ZM326 134Q366 134 397 162Q429 190 447 238Q465 287 465 350Q465 414 447 463Q429 512 397 540Q365 568 324 568Q284 568 253 540Q222 512 204 463Q187 414 187 350Q187 287 204 238Q222 189 254 162Q285 134 326 134Z' },
  '1': { box: [41, 0, 338, 700], path: 'M185 0V500Q152 479 116 468Q79 457 41 460V606Q68 604 97 618Q125 632 153 655Q181 678 203 700H338V0Z' },
  '2': { box: [22, 0, 551, 713], path: 'M48 0V116Q48 143 68 179Q88 214 123 251Q159 288 204 319L292 379Q312 392 332 410Q352 427 365 448Q378 468 378 489Q378 511 368 528Q357 546 336 555Q316 565 283 565Q258 565 239 555Q219 544 206 527Q194 509 188 488L22 516Q32 568 65 613Q99 658 155 685Q210 713 282 713Q364 713 422 684Q480 656 512 606Q543 556 543 490Q543 420 504 369Q466 318 403 275L326 222Q302 206 282 186Q262 166 247 141H551V0Z' },
  '3': { box: [29, -12, 527, 712], path: 'M286 -12Q220 -12 166 8Q111 28 76 67Q40 105 29 161L181 198Q187 186 197 169Q206 152 225 139Q244 127 276 127Q318 127 342 149Q366 172 366 209Q366 231 355 251Q345 270 318 281Q290 293 240 293H188V423H240Q303 423 329 444Q355 465 355 501Q355 522 345 538Q335 554 317 564Q299 573 276 573Q259 573 241 567Q223 561 208 546Q193 531 185 503L35 539Q46 596 84 635Q121 673 173 693Q225 712 280 712Q346 712 399 688Q453 663 484 619Q516 576 516 518Q516 462 484 423Q453 384 404 361Q460 333 494 289Q527 245 527 188Q527 124 493 79Q459 34 404 11Q349 -12 286 -12Z' },
  '4': { box: [18, 0, 609, 700], path: 'M345 0V123H18V252L324 700H497V260H609V123H497V0ZM179 260H345V503Z' },
  '5': { box: [37, -12, 550, 700], path: 'M295 -12Q243 -12 190 6Q137 24 95 58Q54 92 37 142L189 178Q204 152 230 140Q255 127 284 127Q328 127 356 154Q383 180 383 225Q383 266 356 294Q330 323 284 323Q256 323 235 310Q213 297 203 279L58 311L104 700H510V554H240L220 411Q246 426 279 434Q312 443 351 443Q405 442 450 415Q496 388 523 341Q550 295 550 234Q550 161 517 105Q484 50 427 19Q370 -12 295 -12Z' },
  '6': { box: [34, -12, 556, 712], path: 'M299 -12Q229 -12 179 13Q129 38 97 82Q65 126 49 184Q34 243 34 311Q34 387 50 459Q65 531 100 588Q134 645 190 678Q247 712 328 712Q385 712 438 696Q491 680 534 650L456 532Q425 553 390 562Q355 572 328 572Q262 572 222 512Q182 451 183 318L151 337Q174 389 220 421Q266 453 329 453Q396 453 447 421Q498 389 527 335Q556 281 556 214Q556 149 525 98Q493 47 436 17Q378 -12 299 -12ZM300 123Q327 123 349 136Q371 149 384 171Q396 194 396 222Q396 251 384 274Q371 297 349 310Q327 324 300 324Q272 324 250 310Q227 297 214 274Q201 251 201 222Q201 194 214 171Q227 149 250 136Q272 123 300 123Z' },
  '7': { box: [29, 0, 534, 700], path: 'M99 0 356 552H29V700H534V584L277 0Z' },
  '8': { box: [36, -12, 575, 712], path: 'M304 -12Q217 -12 157 12Q97 37 66 80Q36 124 36 182Q36 245 66 293Q96 340 156 367Q108 391 83 430Q57 470 57 522Q57 578 86 621Q115 664 170 688Q225 712 305 712Q384 712 439 688Q495 664 524 621Q554 578 554 522Q554 470 528 430Q503 391 454 367Q513 341 544 293Q575 245 575 182Q575 124 544 80Q513 37 453 12Q394 -12 304 -12ZM305 121Q351 121 381 145Q410 168 410 204Q410 246 381 272Q351 297 305 297Q275 297 251 286Q228 274 214 253Q201 232 201 204Q201 180 214 161Q228 143 251 132Q275 121 305 121ZM305 420Q345 420 371 444Q397 467 397 503Q397 539 371 562Q345 584 305 584Q265 584 239 562Q214 539 214 503Q214 467 239 444Q265 420 305 420Z' },
  '9': { box: [30, -13, 553, 711], path: 'M288 711Q358 711 408 686Q458 662 490 618Q522 574 537 515Q553 457 553 388Q553 312 537 240Q521 169 487 111Q453 54 396 21Q340 -13 259 -13Q202 -13 149 3Q96 19 53 49L130 167Q161 146 196 137Q231 128 258 128Q324 128 365 188Q405 248 403 381L436 362Q412 311 367 278Q321 246 257 246Q191 246 140 278Q88 310 59 365Q30 419 30 485Q30 551 61 602Q93 653 151 682Q209 711 288 711ZM287 576Q259 576 237 563Q215 550 203 528Q190 506 190 477Q190 449 203 426Q215 402 237 389Q259 375 287 375Q315 375 337 389Q359 402 372 426Q385 449 385 477Q385 506 372 528Q359 550 337 563Q315 576 287 576Z' },
};

/** @param {number} n */
const short = (n) => String(Number(n.toFixed(4)));

/**
 * One digit, stretched to fill a place on the icon.
 *
 * @param {string} digit @param {number} left @param {number} width
 * @param {number} top @param {number} bottom
 */
function draw(digit, left, width, top, bottom) {
  const { box, path } = SHAPES[digit];
  const x = width / (box[2] - box[0]);
  const y = (bottom - top) / (box[3] - box[1]);
  const move = [x, 0, 0, -y, left - box[0] * x, bottom + box[1] * y].map(short);
  return `<path transform="matrix(${move.join(' ')})" d="${path}"/>`;
}

/** The outline of icon.svg's tray, moved up and left. Its inner line would be clutter. */
const TRAY =
  '<path transform="translate(-1.5 -2.5) scale(.6667)" d="M5.5 12.5l2-6.5h9l2 6.5V18h-13z" fill="none" stroke="#2a0e07" stroke-width="1.9" stroke-linejoin="round"/>';

/**
 * The digits of a count, 9 of the icon's 16 pixels high, and how wide a badge they need.
 * Fewer pixels were too small to read in a tab.
 *
 * @param {number} count
 */
function badge(count) {
  if (count > MOST) {
    const nines = draw('9', 1, 5, 6, 15) + draw('9', 6.4, 5, 6, 15);
    return {
      width: 16,
      digits: `${nines}<path d="M13 9h1v1h1v1h-1v1h-1v-1h-1v-1h1z"/>`,
    };
  }
  const text = [...String(count)];
  const widths = text.map((digit) => (digit === '1' ? 3.7 : 6));
  const all = widths.reduce((sum, width) => sum + width, text.length - 1);
  const width = Math.max(10, all + 2);
  let left = 16 - (width + all) / 2;
  const digits = text.map((digit, i) => {
    const shape = draw(digit, left, widths[i], 6, 15);
    left += widths[i] + 1;
    return shape;
  });
  return { width, digits: digits.join('') };
}

/**
 * The tray with a badge in the corner. Browsers show it 16 pixels wide, so the badge and
 * its digits start and end on whole pixels from top to bottom, which keeps them sharp.
 *
 * @param {number} count
 */
function icon(count) {
  const { width, digits } = badge(count);
  const x = 16 - width;
  const words = count > MOST ? `${MOST}+` : count;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">',
    `<title>GitHub inbox, ${words} unread</title>`,
    `<rect width="16" height="16" rx="4" fill="#ff8166"/>${TRAY}`,
    // keeps the tray clear of the badge
    `<rect x="${short(x - 1)}" y="4" width="${short(width + 1)}" height="12" rx="4" fill="#ff8166"/>`,
    `<rect x="${short(x)}" y="5" width="${short(width)}" height="11" rx="3.5" fill="#b3140f"/>`,
    `<g fill="#fff">${digits}</g></svg>\n`,
  ].join('');
}

/** @type {Record<string, string>} */
const files = { 'needs-more.svg': icon(MOST + 1) };
for (let n = 1; n <= MOST; n++) files[`needs-${n}.svg`] = icon(n);

/** @param {URL} url */
function read(url) {
  try {
    return readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
  } catch {
    return '';
  }
}

const check = process.argv.includes('--check');
if (!check) mkdirSync(TO, { recursive: true });
const stale = Object.keys(files).filter(
  (name) => read(new URL(name, TO)) !== files[name],
);
if (!check) for (const name of stale) writeFileSync(new URL(name, TO), files[name]);
else if (stale.length) {
  console.error(`These icons are missing or differ: ${stale.join(', ')}`);
  console.error('Run "npm run icons" and commit the result.');
  process.exitCode = 1;
}
