// Opens the page for a test, with the real server behind it.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import { inbox, ME } from '../js/sample.js';

/**
 * @import {Locator, Page} from '@playwright/test'
 * @import {Item, Mark, Rules} from '../../src/github_inbox/web/js/types.js'
 */

const SERVE = fileURLToPath(new URL('serve.py', import.meta.url));
const PYTHON =
  process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');

/**
 * @typedef {object} Saved What the server has.
 * @property {Record<string, Mark>} threads
 * @property {Rules} rules
 * @property {{nav?: number, pane?: number}} layout
 * @property {boolean} sync_asked
 *
 * @typedef {{items?: Item[], gone?: string[], warn?: string}} News
 */

/** The page, and the server behind it. */
export class App {
  /** @type {import('node:child_process').ChildProcessByStdio<import('node:stream').Writable, import('node:stream').Readable, null>} */
  #process;
  /** @type {AsyncIterator<string>} */
  #lines;

  /** @param {Page} page */
  constructor(page) {
    this.page = page;
    this.#process = spawn(PYTHON, [SERVE], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.#lines = createInterface({ input: this.#process.stdout })[
      Symbol.asyncIterator
    ]();
    this.list = page.getByRole('main');
    this.details = page.getByRole('complementary', { name: 'Notification details' });
    this.folders = page.getByRole('navigation');
    this.message = page.locator('#toast');
  }

  /** @param {object} line */
  async #ask(line) {
    this.#process.stdin.write(`${JSON.stringify(line)}\n`);
    const { value } = await this.#lines.next();
    return JSON.parse(value);
  }

  /** @param {{items?: Item[], threads?: Record<string, Mark>}} [start] */
  async open({ items = inbox(), threads = {} } = {}) {
    const { address } = await this.#ask({ me: ME, items, threads });
    await this.page.goto(address);
    await expect(this.page.locator('#fresh')).toContainText('Updated');
  }

  /** Something arrives from GitHub. @param {News} news @returns {Promise<Saved>} */
  arrive(news) {
    return this.#ask(news);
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

/** @typedef {{app: App}} Fixtures */

/** Every test also fails on an error in the page or a break of its security policy. */
export const test = base.extend(
  /** @type {import('@playwright/test').Fixtures<Fixtures, {}, import('@playwright/test').PlaywrightTestArgs>} */ ({
    app: async ({ page }, use) => {
      /** @type {string[]} */
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (/Content Security Policy|TrustedHTML/i.test(message.text()))
          errors.push(message.text());
      });
      const app = new App(page);
      await use(app);
      app.stop();
      expect(errors).toEqual([]);
    },
  }),
);
export { expect };
