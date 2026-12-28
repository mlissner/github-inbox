{
const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
};
const PATHS = {
  menu: 'M4 7h16M4 12h16M4 17h16', issue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11.5v1', pr: 'M6 8.5v7M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 15.5V9a3 3 0 0 0-3-3h-3m2.5-2.5L12 6l2.5 2.5',
  merged: 'M6 8.5v7M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M18 10.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 8.5c1 3 4 4.500 9.500 4.500',
  sec: 'M12 3l7.500 3v5.500c0 4.500-3 8-7.500 9.500-4.500-1.500-7.500-5-7.500-9.500V6zM12 8.500v4M12 15.800v.1', ci: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 9l6 6M15 9l-6 6',
  check: 'M5 12.500l4.500 4.500L19 7.500', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.500V12l3 2', mute: 'M6 9.500a6 6 0 0 1 9.500-4.900M18 10c0 5 2 6 2 6H9M4 16s2-1 2-6M10 20h4M4 4l16 16', mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  x: 'M6 6l12 12M18 6L6 18', inbox: 'M4 13l2.500-8h11L20 13v6H4zM4 13h5l1 2.500h4l1-2.500h5', filter: 'M4 6h16M7 12h10M10 18h4', tune: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 5.500v5M9 13.500v5', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', undo: 'M4 9h10a5 5 0 0 1 0 10H9M8 5L4 9l4 4'
};
const svg = (n, cls = '') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', cls); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', PATHS[n]); s.append(p); return s; };

/* ---------- state ---------- */
const S = { meta: null, items: [], pics: {}, threads: {}, rules: { def: {}, repos: {} }, ready: false, warn: '',
  view: 'inbox', tab: 'needs', repo: '', q: '', open: '', checked: new Set(), limit: 100, ruleRepo: '' };
let vs = [], byId = new Map(), order = [];
const short = r => r.split('/')[1];
const now = () => iso(new Date());

function rejudge() {
  const me = S.meta?.me || '', t = now();
  vs = S.items.map(it => judge(it, S.threads[it.i], S.rules, me, t));
  vs.sort((a, b) => a.at < b.at ? 1 : -1);
  byId = new Map(vs.map(v => [v.it.i, v]));
}
const hit = v => {
  if (S.repo && v.it.r !== S.repo) return false;
  if (!S.q) return true;
  const hay = (v.it.t + ' ' + v.it.r + '#' + v.it.n + ' ' + v.it.b + ' ' + v.it.a + ' ' + v.it.ev.map(e => e.w + ' ' + (e.x || '') + ' ' + (e.il || []).map(c => c.p + ' ' + c.x).join(' ')).join(' ')).toLowerCase();
  return S.q.toLowerCase().split(/\s+/).every(w => hay.includes(w));
};
const inView = () => vs.filter(v => v.box === S.view && hit(v) && (S.view !== 'inbox' || S.tab === 'all' || v.tab === S.tab));

/* ---------- time ---------- */
function ago(at) {
  const s = (Date.now() - new Date(at)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' hr ago';
  if (s < 86400 * 6) return Math.floor(s / 86400) + (s < 172800 ? ' day ago' : ' days ago');
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 86400 * 300 ? 'numeric' : undefined });
}
const when = d => new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = at => new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const time = at => h('time', { datetime: at, title: when(at) }, ago(at));

/* ---------- small pieces ---------- */
function face(who, big) {
  const src = S.pics[who];
  if (src && src.startsWith('https://avatars.githubusercontent.com/')) return h('img', { class: 'av' + (big ? ' lg' : ''), src: src + (src.includes('?') ? '&' : '?') + 's=64', alt: '' });
  let n = 0; for (const c of who) n = (n * 31 + c.charCodeAt(0)) % 360;
  const el = h('span', { class: 'av' + (big ? ' lg' : ''), 'aria-hidden': 'true' }, who.replace(/\W/g, '').slice(0, 2).toUpperCase() || '?');
  el.style.background = `hsl(${n} 45% 72%)`;
  return el;
}
function stateIcon(it) {
  const n = it.k === 'issue' ? 'issue' : it.k === 'pr' ? (it.st === 'merged' ? 'merged' : 'pr') : it.k === 'gh' ? 'inbox' : it.k;
  return svg(n, 's-' + it.st.split(' ')[0]);
}
const kindWord = it => ({ issue: 'issue', pr: 'pull request', sec: 'security alert', ci: 'workflow run' })[it.k] || it.ty;
const safeUrl = u => typeof u === 'string' && u.startsWith('https://') ? u : null;
const link = (u, ...k) => safeUrl(u) ? h('a', { href: u, target: '_blank', rel: 'noopener' }, ...k) : h('span', {}, ...k);
function markdown(src, it) {
  const box = h('div', { class: 'md' });
  if (!window.marked || !window.DOMPurify) { box.textContent = src; box.style.whiteSpace = 'pre-wrap'; return box; }
  try {
    const frag = DOMPurify.sanitize(marked.parse(src, { gfm: true, breaks: true }), { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea', 'iframe', 'video', 'audio', 'svg', 'math'], FORBID_ATTR: ['style', 'color', 'bgcolor', 'class', 'id', 'name'] });
    frag.querySelectorAll('img,picture source').forEach(i => { if (i.tagName === 'SOURCE') return i.remove(); i.replaceWith(link(i.getAttribute('src'), i.alt ? `Image: ${i.alt}` : 'View image')); });
    frag.querySelectorAll('input').forEach(i => { if (i.type !== 'checkbox') i.remove(); else i.disabled = true; });
    frag.querySelectorAll('a').forEach(a => { let u = a.getAttribute('href') || ''; if (u.startsWith('/')) u = 'https://github.com' + u; if (!safeUrl(u)) a.replaceWith(...a.childNodes); else { a.href = u; a.target = '_blank'; a.rel = 'noopener'; } });
    const me = S.meta?.me;
    if (me) {
      const walk = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT), nodes = [];
      while (walk.nextNode()) nodes.push(walk.currentNode);
      for (const n of nodes) {
        if (n.parentElement?.closest('code,a')) continue;
        const parts = n.data.split(new RegExp(`(@${me}(?![\\w-]))`, 'i'));
        if (parts.length > 1) n.replaceWith(...parts.map((p, i) => i % 2 ? h('mark', {}, p) : p));
      }
    }
    box.append(frag);
  } catch { box.textContent = src; box.style.whiteSpace = 'pre-wrap'; }
  return box;
}

/* ---------- navigation ---------- */
function drawNav() {
  const n = b => vs.filter(v => v.box === b).length, unread = vs.filter(v => v.unread).length;
  const go = (view, icon, label, note) => h('button', { 'aria-current': S.view === view && (view !== 'inbox' || !S.repo) ? 'true' : null, onclick: () => { S.view = view; S.repo = ''; shut(); reset(); } }, svg(icon), h('span', {}, label), h('small', {}, note));
  const repos = {};
  for (const v of vs) if (v.box === 'inbox') { const r = repos[v.it.r] ??= { all: 0, un: 0 }; r.all++; if (v.unread) r.un++; }
  $('nav').replaceChildren(
    go('inbox', 'inbox', 'Inbox', unread ? unread + ' unread' : ''), go('snoozed', 'clock', 'Snoozed', n('snoozed') || ''), go('done', 'check', 'Done', ''),
    go('unsub', 'mute', 'Unsubscribed', n('unsub') || ''), go('filtered', 'filter', 'Hidden by rules', n('filtered') || ''), go('rules', 'tune', 'Rules', ''),
    h('h2', {}, 'Repositories'),
    ...Object.entries(repos).sort((a, b) => b[1].un - a[1].un || b[1].all - a[1].all).map(([r, c]) => h('button', { 'aria-current': S.view === 'inbox' && S.repo === r ? 'true' : null, title: r,
      onclick: () => { S.view = 'inbox'; S.repo = S.repo === r ? '' : r; S.tab = 'all'; shut(); reset(); } }, h('span', {}, short(r)), h('small', {}, c.un ? c.un + ' unread' : 'read'))));
}
function shut() { S.open = ''; $('pane').hidden = true; $('app').classList.remove('open', 'menu'); $('menu').setAttribute('aria-expanded', 'false'); }
function reset() { S.checked.clear(); S.limit = 100; draw(); $('main').scrollTop = 0; }

/* ---------- list ---------- */
const TABS = [['needs', 'Needs you', 'Mentions, reviews and assignments waiting on you'], ['yours', 'Your threads', 'Threads you opened, joined or are assigned to'], ['watching', 'Watching', 'Everything else in your repositories'], ['all', 'All', 'The whole inbox']];
const BLURB = { snoozed: 'These come back at the time shown, or sooner if someone mentions you, assigns you or asks for your review.', done: 'Finished threads, and ones where you acted last. New activity brings them back.', unsub: 'These stay quiet unless someone mentions you, assigns you or asks for your review.', filtered: 'Your rules keep these out of the inbox. Open one to see why, or to loosen a rule.' };
function drawTop() {
  const bits = [];
  if (S.view === 'inbox') {
    const pool = vs.filter(v => v.box === 'inbox' && hit(v));
    bits.push(h('div', { class: 'tabs', role: 'group', 'aria-label': 'Inbox sections' }, TABS.map(([k, n, d]) => {
      const un = pool.filter(v => (k === 'all' || v.tab === k) && v.unread).length;
      return h('button', { 'aria-pressed': String(S.tab === k), title: d, onclick: () => { S.tab = k; shut(); reset(); } }, n, un ? h('small', {}, un + ' unread') : '');
    })));
  }
  const rows = inView(), sel = [...S.checked].filter(i => byId.has(i));
  const all = h('input', { type: 'checkbox', id: 'all', 'aria-label': 'Select all in this list', onchange: e => { S.checked = new Set(e.target.checked ? rows.map(v => v.it.i) : []); draw(); } });
  all.checked = sel.length > 0 && sel.length === rows.length; all.indeterminate = sel.length > 0 && sel.length < rows.length;
  const count = `${rows.length} ${rows.length === 1 ? 'thread' : 'threads'}`;
  bits.push(h('div', { class: 'bar' }, rows.length ? all : null, sel.length
    ? [h('strong', {}, sel.length + ' selected'), ...actions(sel, true)]
    : [h('span', {}, BLURB[S.view] ? BLURB[S.view] : S.repo ? [h('strong', {}, short(S.repo)), ', ' + count] : count), S.repo ? h('button', { class: 'btn', onclick: () => { S.ruleRepo = S.repo; S.view = 'rules'; shut(); reset(); } }, svg('tune'), 'Rules for this repository') : null]));
  $('top').replaceChildren(...bits);
}
function actions(ids, words) {
  const v = byId.get(ids[0]), box = v?.box;
  const mk = (icon, label, fn, main) => h('button', { class: words ? 'btn' + (main ? ' main' : '') : 'icon', title: label, 'aria-label': words ? null : label, onclick: e => { e.stopPropagation(); fn(e.currentTarget); } }, svg(icon), words ? label : null);
  if (box === 'inbox') return [mk('check', 'Done', () => act('done', ids), true), mk('clock', 'Snooze', el => snoozeMenu(el, ids)), mk('mute', 'Unsubscribe', () => act('unsub', ids)), words && ids.length === 1 ? null : mk('mail', v.unread ? 'Mark read' : 'Mark unread', () => act(v.unread ? 'read' : 'unread', ids))];
  if (box === 'snoozed') return [mk('undo', 'Bring back now', () => act('wake', ids), true), mk('clock', 'Change time', el => snoozeMenu(el, ids)), mk('check', 'Done', () => act('done', ids))];
  if (box === 'unsub') return [mk('undo', 'Subscribe again', () => act('resub', ids), true)];
  if (box === 'done') return [mk('undo', 'Move to inbox', () => act('back', ids), true), mk('clock', 'Snooze', el => snoozeMenu(el, ids)), mk('mute', 'Unsubscribe', () => act('unsub', ids))];
  return [mk('clock', 'Snooze', el => snoozeMenu(el, ids)), mk('mute', 'Unsubscribe', () => act('unsub', ids))];
}
const HOT = new Set(['mention', 'review_requested', 'assigned', 'changes_requested']);
function row(v) {
  const it = v.it, L = v.lead, extra = also(v, S.meta.me);
  if (v.woke) extra.unshift('back from snooze'); if (v.early) extra.unshift('back early from snooze');
  if (v.waiting && L.by !== 'review_requested' && !extra.some(x => x.endsWith('asked for your review'))) extra.push('your review is still requested');
  const ck = h('input', { type: 'checkbox', 'aria-label': 'Select ' + it.t, onchange: e => { e.target.checked ? S.checked.add(it.i) : S.checked.delete(it.i); drawTop(); } });
  ck.checked = S.checked.has(it.i);
  return h('div', { class: `row${v.unread ? ' new' : ''}${S.open === it.i ? ' sel' : ''}`, data: { id: it.i }, onclick: e => { if (!e.target.closest('.ck,.acts')) openItem(it.i); } },
    h('label', { class: 'ck' }, ck),
    h('button', { class: 'body', 'aria-label': `${v.unread ? 'Unread. ' : ''}${it.t}. ${L.w} ${L.text}` },
      h('span', { class: 'ti' }, stateIcon(it), h('b', {}, it.t), h('span', { class: 'where' }, it.k === 'sec' || it.k === 'ci' || !it.n ? short(it.r) : `${short(it.r)} #${it.n}`)),
      h('span', { class: 'why' }, face(L.w), h('p', {}, h('em', { class: HOT.has(L.by) ? 'hot' : '' }, h('strong', {}, L.w), ' ' + L.text + (L.e && v.at.slice(0, 10) !== L.e.at.slice(0, 10) ? ' on ' + day(L.e.at) : '')), L.quote ? ': ' + L.quote : '')),
      extra.length ? h('span', { class: 'also', style: 'display:block' }, 'Also: ' + extra.join(', ')) : null),
    h('div', { class: 'end', title: 'Latest activity' }, v.box === 'snoozed' ? h('span', {}, 'Back ' + when(v.st.s)) : time(v.at)),
    h('div', { class: 'acts' }, actions([it.i], false)));
}
function drawList() {
  if (S.view === 'rules') return;
  const rows = inView(); order = rows.map(v => v.it.i);
  if (!S.ready) return;
  if (!rows.length) {
    const msg = S.q ? ['No matches', 'Try fewer words, or look in another folder.'] : S.view === 'inbox' ? S.tab === 'needs' ? ['Nothing is waiting on you', 'Mentions, review requests and assignments will show up here.'] : ['All clear', 'New activity will show up here.'] : S.view === 'snoozed' ? ['Nothing snoozed', 'Snooze a thread and it leaves the inbox until the time you pick.'] : ['Nothing here', ''];
    $('list').replaceChildren(S.items.length ? h('p', { class: 'empty' }, h('b', {}, msg[0]), msg[1]) : h('p', { class: 'empty' }, h('b', {}, 'No notifications yet'), S.meta.syncing ? 'Fetching them from GitHub.' : 'New ones show up here by themselves.'));
    return;
  }
  $('list').replaceChildren(...rows.slice(0, S.limit).map(row), rows.length > S.limit ? h('button', { class: 'btn more', onclick: () => { S.limit += 100; drawList(); } }, `Show more, ${rows.length - S.limit} left`) : '');
}

/* ---------- details ---------- */
function openItem(id) {
  S.open = id; const v = byId.get(id); if (!v) return;
  drawPane(true); $('app').classList.add('open'); $('app').classList.remove('menu');
  document.querySelectorAll('.row.sel').forEach(r => r.classList.remove('sel'));
  document.querySelector(`.row[data-id="${CSS.escape(id)}"]`)?.classList.add('sel');
  if (v.unread) act('read', [id], true);
  post('open', { id }).catch(() => {});
}
function eventRow(it, e, isNew) {
  const own = e.w === S.meta.me, by = kindsOf(e).find(k => DIRECT.has(k)) || kindsOf(e)[0];
  const said = own ? { comment: 'commented', review_comment: 'reviewed', approved: 'approved this', changes_requested: 'requested changes', merged: 'merged this', closed: 'closed this', opened_issue: 'opened this issue', opened_pr: 'opened this pull request', reopened: 'reopened this' }[e.k] || verb(it, e, e.k, '') : verb(it, e, by || e.k, S.meta.me);
  const big = e.x && !['labeled', 'planning', 'renamed', 'xref', 'commits'].includes(e.k) || e.il?.length;
  const detail = ['labeled', 'planning', 'renamed'].includes(e.k) ? ': ' + e.x : '';
  const tune = !own && by ? h('button', { class: 'tune', onclick: ev => { ev.stopPropagation(); tuneMenu(ev.currentTarget, it, e); } }, 'Adjust rule') : null;
  return h('div', { class: 'ev' + (big ? '' : ' min') }, face(e.w, big), h('div', {},
    h('div', { class: 'hd' }, h('strong', {}, own ? 'You' : e.w), h('span', {}, said + detail), e.k === 'xref' ? link(e.u, e.x) : null, safeUrl(e.u) && e.k !== 'xref' ? h('a', { href: e.u, target: '_blank', rel: 'noopener' }, time(e.at)) : time(e.at), isNew ? h('span', { class: 'tag' }, 'New') : null, tune),
    e.k === 'commits' && e.x ? h('div', { class: 'md' }, h('ul', {}, e.x.split('\n').map(l => h('li', {}, l)))) : null,
    big && e.x ? markdown(e.x, it) : null,
    (e.il || []).map(c => h('div', { class: 'il' }, link(c.u, c.p + (c.l ? ', line ' + c.l : '')), c.h ? h('pre', {}, c.h.split('\n').map(l => h('span', { class: l[0] === '+' ? 'p' : l[0] === '-' ? 'm' : '' }, l + '\n'))) : null, markdown(c.x, it))),
    e.iln > (e.il?.length || 0) ? h('p', { class: 'also', style: 'margin-left:0' }, `${e.iln - (e.il?.length || 0)} more code comments on GitHub`) : null));
}
function drawPane(top) {
  const v = byId.get(S.open), p = $('pane');
  if (!v) { p.hidden = true; $('app').classList.remove('open'); return; }
  const it = v.it, me = S.meta.me, L = v.lead, cutNew = p.dataset.id === it.i ? p.dataset.cut : (v.st.r || '');
  p.dataset.id = it.i; p.dataset.cut = cutNew;
  const state = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed', 'not planned': 'Closed as not planned', failed: 'Failed' }[it.st] || (it.k === 'gh' ? '' : it.st[0].toUpperCase() + it.st.slice(1) + ' severity');
  const facts = [state && h('span', { class: 's-' + it.st.split(' ')[0], style: 'display:inline-flex;gap:5px;align-items:center' }, stateIcon(it), h('b', {}, state))];
  if (it.k === 'pr' || it.k === 'issue') facts.push(h('span', { title: when(it.c) }, `Opened by ${it.a === me ? 'you' : it.a} on ${day(it.c)}`));
  if (it.files != null) facts.push(h('span', {}, `${it.files} ${it.files === 1 ? 'file' : 'files'}, ${it.add} added and ${it.rem} removed lines`));
  if (it.ci) facts.push(h('span', { class: it.ci.s === 'failing' ? 's-failed' : it.ci.s === 'passing' ? 's-open' : 's-medium', title: it.ci.f.join(', ') }, it.ci.s === 'failing' ? `Checks failing: ${it.ci.f.slice(0, 3).join(', ')}` : `Checks ${it.ci.s}`));
  if (it.conf) facts.push(h('span', { class: 's-failed' }, 'Has merge conflicts'));
  if (it.rq?.length) facts.push(h('span', {}, 'Waiting for review from ' + it.rq.map(x => x === me ? 'you' : x).join(', ')));
  if (it.as.length) facts.push(h('span', {}, 'Assigned to ' + it.as.map(x => x === me ? 'you' : x).join(', ')));
  if (it.lb.length) facts.push(h('span', {}, 'Labels: ' + it.lb.map(l => l.n).join(', ')));
  const rule = L.by && KIND[L.by], lvl = rule && levelFor(S.rules, it.r, L.by);
  const words = { all: rule?.two ? 'on' : 'every thread', inv: 'if I’m involved', mine: 'only mine', off: 'off' };
  const botOff = L.e?.b && !admits(levelFor(S.rules, it.r, 'bots'), closeness(it));
  const openRules = () => { S.ruleRepo = it.r; S.view = 'rules'; shut(); reset(); };
  const reason = h('section', { class: 'reason' }, h('h3', {}, v.box === 'filtered' ? 'Hidden by your rules' : `${L.w} ${L.text}${L.e ? ' on ' + day(L.e.at) : ''}`),
    h('p', {}, it.rel.length ? 'You’re connected because ' + it.rel.map(r => RELWORD[r]).join(', ') + '. ' : it.k === 'issue' || it.k === 'pr' ? `You have no part in this thread; it shows because you follow ${short(it.r)}. ` : '', it.raw ? 'Fetching the details from GitHub. ' : it.k === 'gh' ? 'GitHub gives only the title and reason for this one, so open it there for the rest. ' : '',
      v.box === 'filtered' ? `Latest: ${L.w} ${L.text}. ` : '', rule ? `Rule for “${botOff ? 'Bots' : rule.n}” in ${short(it.r)}: ${botOff ? words[levelFor(S.rules, it.r, 'bots')] : words[lvl]}. ` : '', h('button', { onclick: openRules }, 'Change rules')));
  const evs = it.ev, big = ['comment', 'approved', 'changes_requested', 'review_comment', 'security', 'ci_failed'];
  const freshSet = new Set(v.show.map(h => h.e));
  const head = evs.filter(e => freshSet.has(e) || (big.includes(e.k) && !e.old && !(e.b && !freshSet.has(e))));
  const rest = evs.filter(e => !head.includes(e) && e.k !== 'own' && !(e.k.startsWith('opened')));
  const acts = [...actions([it.i], true), safeUrl(it.url) ? h('a', { class: 'btn', href: it.url, target: '_blank', rel: 'noopener' }, svg('out'), 'Open on GitHub') : null];
  p.replaceChildren(h('div', { class: 'pbar' }, acts, h('button', { class: 'icon', 'aria-label': 'Close details', title: 'Close', onclick: () => { shut(); draw(); } }, svg('x'))),
    h('div', { class: 'ph' }, h('p', { class: 'sub' }, `${it.r}, ${kindWord(it)}${it.k === 'issue' || it.k === 'pr' || it.k === 'gh' && it.n ? ' #' + it.n : ''}`), h('h2', {}, link(it.url, it.t)), h('p', { class: 'sub' }, facts.filter(Boolean))), reason,
    ...head.filter(e => !(e.k.startsWith('opened') && it.b)).map(e => eventRow(it, e, v.box === 'inbox' && e.w !== me && freshSet.has(e) && e.at > cutNew)),
    it.b ? h('details', { open: head.every(e => e.k.startsWith('opened') || ['review_requested', 'assigned', 'ready', 'merged', 'closed'].includes(e.k)) }, h('summary', {}, `Description by ${it.a === me ? 'you' : it.a}, ${day(it.c)}`), markdown(it.b, it)) : '',
    rest.length ? h('details', {}, h('summary', {}, 'Other activity: bots, commits, labels and links'), rest.map(e => eventRow(it, e))) : '',
    it.more ? h('p', { class: 'also', style: 'margin:12px 20px 30px' }, `${it.more} earlier events are on GitHub`) : '');
  p.hidden = false; if (top) p.scrollTop = 0;
}

/* ---------- acting on threads ---------- */
const sending = new Map(); // threads with a change on its way: what the server says about them is out of date
async function post(path, body = {}) {
  const r = await api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(r.status);
}
let chain = Promise.resolve();
function save(path, patch) {
  return chain = chain.then(() => post(path, patch)).catch(() => { version = 0; say('That change could not be saved.'); });
}
function put(changes) {
  for (const [id, c] of Object.entries(changes)) { S.threads[id] = { ...S.threads[id], ...c }; sending.set(id, (sending.get(id) || 0) + 1); }
  save('threads', changes).then(() => { for (const id of Object.keys(changes)) sending.get(id) > 1 ? sending.set(id, sending.get(id) - 1) : sending.delete(id); });
}
const LABEL = { done: 'Marked done', unsub: 'Unsubscribed', read: 'Marked read', unread: 'Marked unread', wake: 'Back in the inbox', resub: 'Subscribed again', back: 'Moved to the inbox' };
function act(what, ids, quiet, until) {
  const t = now(), changes = {}, before = {};
  for (const id of ids) {
    const o = S.threads[id] || {}; before[id] = { d: o.d || '', r: o.r || '', s: o.s || '', sa: o.sa || '', x: o.x || '', n: o.n || 0 };
    changes[id] = { done: { d: t, r: t, s: '', sa: '', n: 0 }, read: { r: t, n: 0 }, unread: { n: 1 }, unsub: { x: t, s: '', sa: '', r: t, n: 0 }, resub: { x: '' }, wake: { s: t, sa: o.sa || t, n: 1 }, back: { s: t, sa: t, n: 1 }, snooze: { s: until, sa: t, r: t, n: 0, x: '' } }[what];
  }
  const at = order.indexOf(S.open), moving = ids.includes(S.open) && !['read', 'unread'].includes(what);
  put(changes); rejudge(); S.checked.clear();
  if (moving) { const next = order.slice(at + 1).find(i => !ids.includes(i)) || order.slice(0, at).reverse().find(i => !ids.includes(i)); if (next && innerWidth > 820) { draw(); openItem(next); } else { shut(); draw(); } }
  else draw();
  if (!quiet) say((what === 'snooze' ? 'Snoozed until ' + when(until) : LABEL[what]) + (ids.length > 1 ? `, ${ids.length} threads` : ''), () => { put(before); rejudge(); draw(); });
}
let toastTimer;
function say(text, undo) {
  $('toast').replaceChildren(text, undo ? h('button', { onclick: () => { $('toast').hidden = true; undo(); } }, 'Undo') : '');
  $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 7000);
}
let popFrom = null;
function pop(at, ...kids) {
  const p = $('pop'), r = at.getBoundingClientRect(); popFrom = at;
  p.replaceChildren(...kids); p.hidden = false;
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px';
  p.style.top = (r.bottom + 6 + p.offsetHeight > innerHeight ? Math.max(8, r.top - p.offsetHeight - 6) : r.bottom + 6) + 'px';
  p.querySelector('button,a')?.focus();
}
function unpop() { $('pop').hidden = true; }
function snoozeMenu(at, ids) {
  const pick = d => { unpop(); act('snooze', ids, false, iso(d)); };
  const inp = h('input', { type: 'datetime-local', id: 'snoozeAt', 'aria-label': 'Snooze until' });
  pop(at, h('h3', {}, 'Snooze until'), ...snoozeTimes().map(([n, d]) => h('button', { class: 'opt', onclick: () => pick(d) }, n, h('small', {}, when(d)))),
    h('form', { onsubmit: e => { e.preventDefault(); const d = new Date(inp.value); if (d > new Date()) pick(d); else say('Pick a time in the future.'); } }, inp, h('button', { class: 'btn' }, 'Set')));
}
function tuneMenu(at, it, e) {
  const kinds = kindsOf(e).concat(e.b ? ['bots'] : []);
  pop(at, ...kinds.flatMap(k => { const cur = levelFor(S.rules, it.r, k);
    return [h('h3', {}, KIND[k].n + ' in ' + short(it.r)), ...(KIND[k].two ? [['all', 'On'], ['off', 'Off']] : LEVELS).map(([l, n]) => h('button', { class: 'opt', 'aria-pressed': String(cur === l), onclick: () => { unpop(); setRule(it.r, k, l); say(`${KIND[k].n} in ${short(it.r)}: ${n.toLowerCase()}`, () => setRule(it.r, k, cur)); } }, n))]; }));
}

/* ---------- rules ---------- */
function setRule(repo, kind, level) {
  const part = repo ? { repos: { [repoKey(repo)]: { [kind]: level } } } : { def: { [kind]: level } };
  const R = S.rules = { def: { ...S.rules.def }, repos: { ...S.rules.repos } };
  if (repo) R.repos[repoKey(repo)] = { ...R.repos[repoKey(repo)], [kind]: level }; else R.def[kind] = level;
  save('rules', part); rejudge(); draw();
}
function drawRules() {
  const repo = S.ruleRepo, scope = vs.filter(v => !repo || v.it.r === repo), y = $('main').scrollTop;
  const counts = {};
  for (const v of scope) for (const e of v.it.ev) { if (e.w === S.meta.me || e.old) continue; for (const k of kindsOf(e).concat(e.b ? ['bots'] : [])) counts[k] = (counts[k] || 0) + 1; }
  const custom = r => Object.values(S.rules.repos?.[repoKey(r)] || {}).some(Boolean);
  const sel = h('select', { id: 'ruleRepo', 'aria-label': 'Repository', onchange: e => { S.ruleRepo = e.target.value; drawRules(); } }, h('option', { value: '' }, 'All repositories (defaults)'), (S.meta?.repos || []).map(r => h('option', { value: r }, r + (custom(r) ? ', customized' : ''))));
  sel.value = repo;
  const shown = scope.filter(v => v.box !== 'filtered').length;
  const out = [h('h2', {}, 'Rules'), h('p', {}, repo ? 'These settings apply to this repository only. Anything you leave alone follows the defaults.' : 'Choose which activity reaches your inbox. These defaults apply everywhere; pick a repository to override them there.'),
    h('div', { class: 'pick' }, sel, repo && custom(repo) ? h('button', { class: 'btn', onclick: () => { const old = S.rules.repos[repoKey(repo)]; const blank = Object.fromEntries(Object.keys(old).map(k => [k, ''])); const setAll = o => { S.rules = { ...S.rules, repos: { ...S.rules.repos, [repoKey(repo)]: o } }; save('rules', { repos: { [repoKey(repo)]: o } }); rejudge(); draw(); }; setAll(blank); say('Back to the defaults for ' + short(repo), () => setAll(old)); } }, 'Use the defaults') : null,
      h('span', { class: 'effect' }, 'Over the last 14 days these rules show ', h('b', {}, String(shown)), ` of ${scope.length} threads`))];
  let g = '';
  for (const k of KINDS) {
    if (k.g !== g) out.push(h('h3', {}, g = k.g));
    const cur = levelFor(S.rules, repo || '-', k.k), eff = repo ? levelFor(S.rules, repo, k.k) : (S.rules.def?.[k.k] || k.def), own = repo && S.rules.repos?.[repoKey(repo)]?.[k.k];
    out.push(h('div', { class: 'rule' }, h('div', {}, h('b', {}, k.n), h('span', {}, [k.d, counts[k.k] ? `${counts[k.k]} in the last 14 days` : 'None in the last 14 days'].filter(Boolean).join('. ') + '. '), own ? h('button', { class: 'x', onclick: () => setRule(repo, k.k, '') }, 'Customized, use default') : ''),
      h('div', { class: 'seg', role: 'group', 'aria-label': k.n }, (k.two ? [['all', 'On'], ['off', 'Off']] : LEVELS).map(([l, n]) => h('button', { id: `r-${k.k}-${l}`, 'aria-pressed': String(eff === l), data: { l }, onclick: () => setRule(repo, k.k, l) }, n)))));
  }
  out.push(h('p', { style: 'margin-top:20px' }, '“If I’m involved” means you opened it, are assigned, were asked to review, commented, or were mentioned. “Only mine” means you opened it or are assigned.'));
  const foc = document.activeElement?.id;
  $('top').replaceChildren(); $('list').replaceChildren(h('div', { class: 'rules' }, out)); $('main').scrollTop = y; if (foc) $(foc)?.focus();
}

/* ---------- drawing and freshness ---------- */
function draw(pane = true) {
  drawNav();
  if (S.view === 'rules') drawRules(); else { drawTop(); drawList(); }
  if (S.open && pane) { byId.has(S.open) ? drawPane() : shut(); }
  drawFresh();
}
function drawFresh() {
  const m = S.meta;
  if (!m) return;
  $('fresh').textContent = m.syncing ? 'Syncing' : m.loading ? `Loading details, ${m.loading} left` : m.at ? 'Updated ' + ago(m.at) : 'Not synced yet';
  $('syncnow').disabled = m.syncing;
  $('notice').hidden = !(S.warn || m.warn); $('notice').textContent = S.warn || m.warn;
}
/* ---------- keyboard and events ---------- */
const KEYS = [['j / k', 'Next or previous'], ['Enter', 'Open details'], ['e', 'Done'], ['s', 'Snooze'], ['m', 'Unsubscribe'], ['u', 'Mark unread'], ['x', 'Select'], ['o', 'Open on GitHub'], ['/', 'Search'], ['Esc', 'Close'], ['?', 'This list']];
$('keys').append(...KEYS.flatMap(([k, d]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, d)]));
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('pop').hidden) { unpop(); popFrom?.focus?.(); } else if (S.open) { shut(); draw(); } return; }
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input:not([type=checkbox]),select,textarea,dialog') || !$('pop').hidden) return;
  const id = S.open || document.activeElement?.closest('.row')?.dataset.id, i = order.indexOf(id), v = byId.get(id);
  const go = n => { const t = order[Math.max(0, Math.min(order.length - 1, n))]; if (t && S.view !== 'rules') { openItem(t); document.querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' }); } };
  const k = { j: () => go(i + 1), k: () => go(i - 1), '/': () => $('q').focus(), '?': () => $('help').showModal(), e: () => v && act('done', [id]), m: () => v && act('unsub', [id]), u: () => v && act('unread', [id]),
    s: () => v && snoozeMenu(document.querySelector('.pbar .btn:nth-child(2)') || document.querySelector('.row.sel') || $('main'), [id]), x: () => { if (!v) return; S.checked.has(id) ? S.checked.delete(id) : S.checked.add(id); drawTop(); drawList(); }, o: () => { document.querySelector('.pbar a.btn')?.click(); } }[e.key];
  if (k) { e.preventDefault(); k(); }
});
addEventListener('pointerdown', e => { if (!$('pop').hidden && !e.target.closest('#pop')) unpop(); if ($('app').classList.contains('menu') && !e.target.closest('nav,#menu')) $('app').classList.remove('menu'); });
let qt; $('q').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value.trim(); if (S.view === 'rules') S.view = 'inbox'; if (S.q && S.view === 'inbox') S.tab = 'all'; shut(); reset(); }, 180); });
$('syncnow').addEventListener('click', () => { S.meta.syncing = true; drawFresh(); post('sync').catch(() => say('The sync could not be started.')); });
/* ---------- column widths: the sidebar in pixels, the details pane as its share of the space beside the sidebar ---------- */
const COLS = { nav: 232, pane: 58 };
let widths = {}, sizing = false;
const edges = () => ({ left: $('main').getBoundingClientRect().left, all: innerWidth - $('main').getBoundingClientRect().left });
function limits(k) {
  if (k === 'nav') return [170, Math.min(480, Math.floor(innerWidth * .4))];
  const { all } = edges();
  return [Math.min(50, Math.ceil(34000 / all)), Math.max(50, Math.floor(100 - 30000 / all))];
}
function layout() {
  const css = $('app').style;
  widths.nav ? css.setProperty('--nav', widths.nav + 'px') : css.removeProperty('--nav');
  widths.pane ? (css.setProperty('--pane', widths.pane + 'fr'), css.setProperty('--list', 100 - widths.pane + 'fr')) : (css.removeProperty('--pane'), css.removeProperty('--list'));
  for (const k of ['nav', 'pane']) $(k + 'size').setAttribute('aria-valuenow', Math.round(widths[k] || COLS[k]));
}
function resize(k, to) { const [lo, hi] = limits(k); widths[k] = to && Math.round(Math.min(hi, Math.max(lo, to)) * 10) / 10; layout(); }
for (const k of ['nav', 'pane']) {
  const el = $(k + 'size'), store = () => save('layout', { [k]: widths[k] || 0 });
  el.addEventListener('pointerdown', e => {
    if (e.button) return;
    const x0 = e.clientX;
    let moved = false;
    const move = m => {
      if (!moved && Math.abs(m.clientX - x0) < 3) return;
      moved = true;
      if (k === 'nav') return resize(k, m.clientX);
      const { left, all } = edges(); resize(k, (1 - (m.clientX - left) / all) * 100);
    };
    const stop = () => { sizing = false; el.classList.remove('on'); document.body.classList.remove('sizing'); el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', stop); if (moved) store(); };
    sizing = true; el.setPointerCapture(e.pointerId); el.classList.add('on'); document.body.classList.add('sizing');
    el.addEventListener('pointermove', move); el.addEventListener('lostpointercapture', stop);
  });
  el.addEventListener('dblclick', () => { resize(k, 0); store(); });
  el.addEventListener('keydown', e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault(); e.stopPropagation();
    resize(k, k === 'nav' ? $('nav').offsetWidth + step * 16 : (widths.pane || $('pane').offsetWidth / edges().all * 100) - step * 2); store();
  });
}
layout();
$('menu').append(svg('menu')); $('menu').addEventListener('click', () => { const o = $('app').classList.toggle('menu'); $('menu').setAttribute('aria-expanded', String(o)); });
setInterval(() => { if (!S.meta) return; const before = vs.filter(v => v.box === 'inbox').length; rejudge(); if (vs.filter(v => v.box === 'inbox').length !== before && $('pop').hidden) draw(); else drawFresh(); }, 30e3);

/* ---------- data: ask what changed since the version we have; the server answers when something does ---------- */
let version = 0;
const wait = ms => new Promise(r => setTimeout(r, ms));
function take(d) {
  const first = !S.ready, open = S.open;
  if (d.full) { S.items = d.items; S.threads = { ...d.threads, ...Object.fromEntries([...sending.keys()].map(i => [i, S.threads[i]])) }; }
  else {
    const fresh = new Map(d.items.map(it => [it.i, it])), gone = new Set(d.gone);
    S.items = S.items.filter(it => !gone.has(it.i) && !fresh.has(it.i)).concat(d.items);
    for (const [i, st] of Object.entries(d.threads)) if (!sending.has(i)) S.threads[i] = st;
  }
  const rules = JSON.stringify(d.rules) !== JSON.stringify(S.rules);
  version = d.v; S.warn = ''; S.meta = d.meta; S.pics = d.pics; S.rules = d.rules; S.ready = true;
  if (!sizing && first) { widths = { ...d.layout }; layout(); }
  if (!first && !d.full && !rules && !d.items.length && !d.gone.length && !Object.keys(d.threads).length) return S.items.length ? drawFresh() : draw();
  rejudge();
  if (first && S.tab === 'needs' && !vs.some(v => v.box === 'inbox' && v.tab === 'needs')) S.tab = vs.some(v => v.box === 'inbox' && v.tab === 'yours') ? 'yours' : 'all';
  // redrawing the list must not take the keyboard focus away
  const at = document.activeElement, row = at?.closest?.('.row')?.dataset.id, box = at?.type === 'checkbox';
  draw(d.full || rules || d.gone.includes(open) || open in d.threads || d.items.some(it => it.i === open));
  if (row) document.querySelector(`.row[data-id="${CSS.escape(row)}"] ${box ? 'input' : '.body'}`)?.focus({ preventScroll: true });
}
(async () => {
  for (;;) {
    let d;
    try {
      const r = await api('state?since=' + version);
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
    } catch (e) {
      S.meta ||= { me: '', at: '', repos: [] };
      S.warn = e.signedOut ? 'This page isn’t signed in. Run “github-inbox” in your terminal, which opens it signed in.'
        : 'GitHub inbox has stopped. Start it again from your terminal with “github-inbox”, and this page will reconnect.';
      drawFresh();
      await wait(3000); continue;
    }
    take(d);
    await wait(d.meta.loading ? 800 : 100); // details arrive in quick succession: draw them in batches
  }
})();
}
