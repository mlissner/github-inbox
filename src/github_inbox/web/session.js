// Signs this page in, and sends its key with every request. See access.py for why this isn't a cookie.
// eslint-disable-next-line no-unused-vars
const api = (() => {
  const KEY = 'github-inbox-key';
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket');

  async function trade() {
    history.replaceState(null, '', location.pathname);
    const r = await fetch('/api/session', { method: 'POST', body: JSON.stringify({ ticket }) });
    if (r.ok) localStorage.setItem(KEY, (await r.json()).key); // a link that was used already must not sign out a page that is signed in
  }
  const ready = ticket ? trade().catch(() => {}) : Promise.resolve();

  return async (path, options = {}) => {
    await ready;
    // read each time: when the app has started again, the tab that it opened has stored a new key
    const headers = { ...options.headers, Authorization: 'Bearer ' + (localStorage.getItem(KEY) || '') };
    const r = await fetch('/api/' + path, { ...options, headers });
    if (r.status === 403) throw Object.assign(new Error('signed out'), { signedOut: true });
    return r;
  };
})();
