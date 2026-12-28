// How the page signs in and sends its key: node tests/session.test.js
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../src/github_inbox/web/session.js'), 'utf8');

function open(hash, { stored, answers = {} } = {}) {
  const asked = [], kept = new Map(stored ? [['github-inbox-key', stored]] : []), shown = [];
  const context = {
    URLSearchParams, location: { hash, pathname: '/' },
    history: { replaceState: (a, b, to) => shown.push(to) },
    localStorage: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
    fetch: async (url, options) => { asked.push([url, options]); const [status, data] = answers[url] || [200, {}]; return { status, ok: status === 200, json: async () => data }; },
  };
  vm.runInNewContext(code + ';globalThis.api = api', context);
  return { api: context.api, asked, kept, shown };
}
const sent = page => page.asked.at(-1)[1].headers.Authorization;

(async () => {
  let page = open('#ticket=t1', { answers: { '/api/session': [200, { key: 'new' }] }, stored: 'old' });
  await page.api('state?since=0');
  assert.deepEqual(page.asked.map(a => a[0]), ['/api/session', '/api/state?since=0'], 'signs in first');
  assert.equal(page.asked[0][1].body, '{"ticket":"t1"}');
  assert.equal(sent(page), 'Bearer new');
  assert.deepEqual(page.shown, ['/'], 'the ticket leaves the address bar');

  page = open('#ticket=used', { answers: { '/api/session': [403, {}] }, stored: 'old' });
  await page.api('sync', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  assert.equal(sent(page), 'Bearer old', 'a used link does not sign the page out');
  assert.equal(page.asked.at(-1)[1].headers['Content-Type'], 'application/json');

  page = open('', { stored: 'old' });
  await page.api('sync');
  page.kept.set('github-inbox-key', 'new'); // the app started again and opened another tab
  await page.api('sync');
  assert.equal(sent(page), 'Bearer new');

  page = open('', { answers: { '/api/sync': [403, {}] } });
  await assert.rejects(page.api('sync'), e => e.signedOut === true);
  console.log('ok');
})();
