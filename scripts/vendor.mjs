// Copies the libraries that the page uses from node_modules into the app, so that
// the app runs without npm: npm run vendor
// With --check, only reports whether the copies match the versions in package.json.
import { readFileSync, writeFileSync } from 'node:fs';

const FROM = new URL('../node_modules/', import.meta.url);
const TO = new URL('../src/github_inbox/web/vendor/', import.meta.url);
const FILES = {
  'marked/lib/marked.umd.js': 'marked.min.js',
  'marked/LICENSE': 'marked-LICENSE.txt',
  'dompurify/dist/purify.min.js': 'purify.min.js',
  'dompurify/LICENSE': 'dompurify-LICENSE.txt',
};

/** @param {URL} url */
const read = (url) =>
  readFileSync(url, 'utf8')
    .replaceAll('\r\n', '\n')
    // The source maps are not copied, so don't point the browser at them.
    .replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n');

const check = process.argv.includes('--check');
let stale = false;
for (const [from, to] of Object.entries(FILES)) {
  const wanted = read(new URL(from, FROM));
  if (!check) {
    writeFileSync(new URL(to, TO), wanted);
  } else if (read(new URL(to, TO)) !== wanted) {
    console.error(`vendor/${to} differs from node_modules/${from}`);
    stale = true;
  }
}
if (stale) {
  console.error('Run "npm run vendor" and commit the result.');
  process.exitCode = 1;
}
