// Opens the page for a test, with the real server behind it.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import { inbox, ME } from '../js/sample.js';

/**
 * @import {Locator, Page} from '@playwright/test'
 * @import {Item, ThreadEvent, Update} from '../../src/github_inbox/web/js/types.js'
 */

const SERVE = fileURLToPath(new URL('serve.py', import.meta.url));
const PYTHON =
  process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');

/**
 * @typedef {Update & {sync_asked: boolean, sent: [method: string, body: object | string][], asked_for_reactions: string[][]}} Saved What
 *   the server has, and what it sent to GitHub.
 *
 * `send` sends the replies that wait, `refuse` has methods that GitHub then refuses, and
 * `build` makes the page out of date.
 * @typedef {{threads?: Item[], removed?: string[], warning?: string, notice?: string, build?: string, earlier?: Earlier, send?: boolean, refuse?: string[], reactions?: Reacted, locked?: string[]}} News
 *
 * The comments that threads leave out, by thread.
 * @typedef {Record<string, ThreadEvent[]>} Earlier
 *
 * Who reacted, by the node_id of a text and then by emoji.
 * @typedef {Record<string, Record<string, string[]>>} Reacted
 *
 * What you did before, as model.py's SavedState keeps it.
 * @typedef {{read_at?: string, snoozed_until?: string, snoozed_at?: string, unsubscribed_at?: string}} Did
 */

/** The page, and the server behind it. */
export class App {
  /** @type {import('node:child_process').ChildProcessByStdio<import('node:stream').Writable, import('node:stream').Readable, null>} */
  #process;
  /** @type {AsyncIterator<string>} */
  #lines;

  /**
   * For hostile comments only. Some versions of Chromium report the styles that they
   * refuse while DOMPurify is still taking the comment apart, away from the page.
   */
  mayRefuseStyles = false;

  /** @param {Page} page */
  constructor(page) {
    this.page = page;
    this.#process = spawn(PYTHON, [SERVE], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.#lines = createInterface({ input: this.#process.stdout })[
      Symbol.asyncIterator
    ]();
    this.list = page.getByRole('main');
    this.details = page.getByRole('complementary', { name: 'Notification details' });
    /** The title of the open thread; the details are there without one too. */
    this.thread = this.details.locator('[data-focus="details:title"]');
    this.folders = page.getByRole('navigation');
    this.message = page.locator('#toast');
  }

  /** @param {object} line */
  async #ask(line) {
    this.#process.stdin.write(`${JSON.stringify(line)}\n`);
    const { value } = await this.#lines.next();
    return JSON.parse(value);
  }

  /** @param {{threads?: Item[], states?: Record<string, Did>, earlier?: Earlier, reactions?: Reacted}} [start] */
  async open({ threads = inbox(), states = {}, earlier = {}, reactions = {} } = {}) {
    const { address } = await this.#ask({
      login: ME,
      threads,
      states,
      earlier,
      reactions,
    });
    await this.page.goto(address);
    await expect(this.page.locator('#fresh')).toContainText('Updated');
  }

  /** Something arrives from GitHub. @param {News} news @returns {Promise<Saved>} */
  arrive(news) {
    return this.#ask(news);
  }

  /**
   * Who can be mentioned on GitHub.
   *
   * @param {Record<string, string>} people Names by login.
   * @param {Record<string, Record<string, string>>} teams Names by slug, by the path to
   *   ask for them.
   */
  async allowMentions(people, teams) {
    await this.#ask({ people, teams });
  }

  /** How often GitHub was asked who can be mentioned. @returns {Promise<number>} */
  async askedForPeople() {
    return (await this.#ask({})).asked_for_people;
  }

  /** What the terminal gives when you start the app again. @returns {Promise<string>} */
  async newLink() {
    return (await this.#ask({})).address;
  }

  /** @returns {Promise<Saved>} */
  saved() {
    return this.#ask({});
  }

  /** @param {string} title @returns {Locator} */
  row(title) {
    return this.list.getByRole('listitem').filter({ hasText: title });
  }

  /** The part of a row that opens it. @param {string} title */
  opener(title) {
    return this.row(title).locator('.body');
  }

  stop() {
    this.#process.kill();
  }
}

/**
 * Where an element is. A redraw can replace it while the browser is being asked, and
 * there is no answer then, so this asks again.
 *
 * @param {Locator} element
 */
export async function boxOf(element) {
  let box = await element.boundingBox();
  await expect
    .poll(async () => {
      box ??= await element.boundingBox();
      return box;
    })
    .not.toBeNull();
  if (!box) throw new Error('it is not on the page');
  return box;
}

/** @typedef {{app: App}} Fixtures */

/** Every test also fails on an error in the page or a break of its security policy. */
export const test = base.extend(
  /** @type {import('@playwright/test').Fixtures<Fixtures, {}, import('@playwright/test').PlaywrightTestArgs>} */ ({
    app: async ({ page }, use) => {
      /** @type {string[]} */
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      const app = new App(page);
      page.on('console', (message) => {
        const text = message.text();
        if (app.mayRefuseStyles && text.startsWith('Applying inline style')) return;
        if (/Content Security Policy|TrustedHTML/i.test(text)) errors.push(text);
      });
      await use(app);
      app.stop();
      expect(errors).toEqual([]);
    },
  }),
);
export { expect };
