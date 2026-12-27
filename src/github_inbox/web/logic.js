/* Pure rules: what counts as a notification, why, and where it goes. No DOM here. */
const KINDS = [
  { g: 'Aimed at you', k: 'mention', n: 'You are mentioned', d: 'Someone writes your @name', two: 1, def: 'all' },
  { g: 'Aimed at you', k: 'review_requested', n: 'Your review is requested', d: 'On a pull request', two: 1, def: 'all' },
  { g: 'Aimed at you', k: 'assigned', n: 'You are assigned', d: 'To an issue or pull request', two: 1, def: 'all' },
  { g: 'Aimed at you', k: 'team_mention', n: 'A team is mentioned', d: 'Or a team is asked to review', def: 'all' },
  { g: 'Conversation', k: 'comment', n: 'Comments', d: 'Replies on issues and pull requests', def: 'inv' },
  { g: 'Conversation', k: 'review_comment', n: 'Review comments', d: 'Notes left on the code, without a verdict', def: 'inv' },
  { g: 'Conversation', k: 'approved', n: 'Approvals', d: 'Someone approves a pull request', def: 'mine' },
  { g: 'Conversation', k: 'changes_requested', n: 'Changes requested', d: 'A reviewer blocks a pull request', def: 'mine' },
  { g: 'Progress', k: 'opened_issue', n: 'New issues', d: 'Someone opens an issue', def: 'all' },
  { g: 'Progress', k: 'opened_pr', n: 'New pull requests', d: 'Someone opens a pull request', def: 'all' },
  { g: 'Progress', k: 'ready', n: 'Ready for review', d: 'A draft becomes ready', def: 'inv' },
  { g: 'Progress', k: 'merged', n: 'Merges', d: 'A pull request is merged', def: 'inv' },
  { g: 'Progress', k: 'closed', n: 'Closed', d: 'Closed without a merge', def: 'inv' },
  { g: 'Progress', k: 'reopened', n: 'Reopened', d: 'A closed thread opens again', def: 'inv' },
  { g: 'Progress', k: 'commits', n: 'New commits', d: 'Pushed to a pull request', def: 'off' },
  { g: 'Housekeeping', k: 'renamed', n: 'Title changes', d: '', def: 'off' },
  { g: 'Housekeeping', k: 'labeled', n: 'Label changes', d: '', def: 'off' },
  { g: 'Housekeeping', k: 'planning', n: 'Project and milestone changes', d: 'Boards, milestones, sub-issues, blockers', def: 'off' },
  { g: 'Housekeeping', k: 'xref', n: 'Linked from elsewhere', d: 'Another issue or pull request refers to it', def: 'off' },
  { g: 'Housekeeping', k: 'other', n: 'Everything else', d: 'Releases, discussions and whatever GitHub gives no details for', def: 'all' },
  { g: 'Automation', k: 'bots', n: 'Bots', d: 'Limits everything above when a bot does it', def: 'mine' },
  { g: 'Automation', k: 'ci_failed', n: 'Your failed workflow runs', d: 'Runs that you started', two: 1, def: 'all' },
  { g: 'Automation', k: 'security', n: 'Security alerts', d: 'New vulnerable dependencies', two: 1, def: 'all' }
];
const KIND = Object.fromEntries(KINDS.map(k => [k.k, k]));
const LEVELS = [['all', 'Every thread'], ['inv', 'If I’m involved'], ['mine', 'Only mine'], ['off', 'Off']];
const RANK = { off: 0, mine: 1, inv: 2, all: 3 };
const DIRECT = new Set(['mention', 'review_requested', 'assigned']);
const repoKey = r => r.replace(/[^\w-]/g, '_');

function levelFor(rules, repo, kind) {
  const own = rules.repos?.[repoKey(repo)]?.[kind];
  return RANK[own] !== undefined ? own : RANK[rules.def?.[kind]] !== undefined ? rules.def[kind] : KIND[kind].def;
}
/* How close I am to a thread: 3 anyone's, 2 involved, 1 mine. A level admits threads at or below its rank. */
function closeness(it) { return it.rel.includes('author') || it.rel.includes('assignee') ? 1 : it.rel.length ? 2 : 3; }
function admits(level, near) { return RANK[level] >= near && level !== 'off'; }

/* The rules an event could enter by. One comment can be both a comment and a mention. */
function kindsOf(e) {
  const out = [];
  if (e.m) out.push('mention');
  if (e.tm) out.push('team_mention');
  if (e.k !== 'team_mention') out.push(e.k);
  return out.filter(k => KIND[k]);
}
function admittedBy(it, e, rules, me) {
  if (e.w === me || e.old) return null;
  const near = closeness(it);
  if (e.b && !admits(levelFor(rules, it.r, 'bots'), near)) return null;
  return kindsOf(e).find(k => admits(levelFor(rules, it.r, k), DIRECT.has(k) ? 1 : near)) || null;
}

/* Everything the list needs to know about one thread. st = {d done, r read, s snooze until, sa snoozed at, x unsubscribed at, n kept unread} */
function judge(it, st, rules, me, now) {
  st = st || {};
  const cut = [it.lm || '', st.d || ''].sort().pop();
  const hits = [];
  for (const e of it.ev) { const by = admittedBy(it, e, rules, me); if (by) hits.push({ e, by }); }
  const pendReq = it.pend && admits(levelFor(rules, it.r, 'review_requested'), 1) ? it.ev.filter(e => e.k === 'review_requested').pop() : null;
  const waiting = pendReq && !(st.d && st.d >= pendReq.at);
  const fresh = hits.filter(h => h.e.at > cut);
  if (waiting && !fresh.some(h => h.e === pendReq)) fresh.unshift({ e: pendReq, by: 'review_requested' });
  const direct = fresh.filter(h => DIRECT.has(h.by));
  const seen = st.r || '';
  const v = { it, st, fresh, hits, waiting: !!waiting, woke: false };
  const snoozing = st.s && st.s > now;
  const pierced = since => direct.some(h => h.e.at > (since || ''));
  if (st.x && !pierced(st.x)) v.box = 'unsub';
  else if (snoozing && !pierced(st.sa)) v.box = 'snoozed';
  else if (st.s && !(st.d && st.d > st.sa)) { v.box = 'inbox'; v.woke = !snoozing; v.early = snoozing; if (!fresh.length) v.fresh = hits.length ? hits.slice(-1) : it.ev.slice(-1).map(e => ({ e, by: e.k })); }
  else if (fresh.length) v.box = 'inbox';
  else if (hits.length) v.box = 'done';
  else v.box = 'filtered';
  if (!v.fresh.length) v.fresh = [];
  const show = v.fresh.length ? v.fresh : hits.length ? hits : it.ev.filter(e => !e.old && e.w !== me).map(e => ({ e, by: null }));
  v.show = show;
  v.lead = lead(it, show, v.waiting, me);
  v.at = v.woke ? st.s : show.length ? show.reduce((a, h) => h.e.at > a ? h.e.at : a, '') : it.u;
  v.unread = v.box === 'inbox' && (!!st.n || (v.woke ? !(st.r > st.s) : v.fresh.some(h => h.e.at > seen)));
  const L = v.lead;
  const open = it.st === 'open' || it.st === 'draft';
  v.needs = v.box === 'inbox' && (v.waiting || ['mention', 'assigned'].includes(L.by) || (it.k === 'ci') ||
    (it.rel.includes('author') && open && ['changes_requested', 'approved'].includes(L.by)));
  v.tab = v.needs ? 'needs' : it.rel.length ? 'yours' : 'watching';
  return v;
}
/* The one event that best explains the row. */
const WEIGHT = ['mention', 'review_requested', 'changes_requested', 'assigned', 'approved', 'ci_failed', 'security', 'team_mention', 'comment', 'review_comment', 'opened_issue', 'opened_pr', 'reopened', 'ready', 'merged', 'closed', 'commits', 'renamed', 'xref', 'labeled', 'planning'];
function lead(it, show, waiting, me) {
  const w = h => { const i = WEIGHT.indexOf(h.by || h.e.k); return i < 0 ? 99 : i; };
  const best = [...show].sort((a, b) => w(a) - w(b) || (a.e.at < b.e.at ? 1 : -1))[0];
  if (!best) return { by: null, e: null, w: it.a, text: 'Nothing new', quote: '' };
  const by = best.by || best.e.k;
  return { by, e: best.e, w: best.e.w, text: verb(it, best.e, by, me), quote: quoteOf(it, best.e, by === 'mention' && me) };
}
const thing = it => it.k === 'pr' ? 'pull request' : 'issue';
function whose(it, me) { return it.a === me ? 'your ' + thing(it) : it.as.includes(me) ? 'the ' + thing(it) + ' assigned to you' : 'this ' + thing(it); }
function verb(it, e, by, me) {
  const w = whose(it, me);
  switch (by) {
    case 'mention': return e.k === 'opened_issue' || e.k === 'opened_pr' ? `mentioned you when opening this ${thing(it)}` : 'mentioned you';
    case 'team_mention': return it.k === 'gh' ? 'mentioned a team you’re on' : e.rq ? `asked @${e.tm} to review` : `mentioned @${e.tm}`;
    case 'review_requested': return 'asked for your review';
    case 'assigned': return 'assigned this to you';
    case 'approved': return `approved ${w}`;
    case 'changes_requested': return `requested changes on ${w}`;
    case 'review_comment': return e.iln ? `left ${e.iln} code ${e.iln === 1 ? 'comment' : 'comments'} on ${w}` : `reviewed ${w}`;
    case 'comment': return `commented on ${w}`;
    case 'opened_issue': return 'opened this issue';
    case 'opened_pr': return 'opened this pull request';
    case 'merged': return `merged ${w}`;
    case 'closed': return `closed ${w}`;
    case 'reopened': return `reopened ${w}`;
    case 'ready': return 'marked this ready for review';
    case 'commits': return e.n > 1 ? `pushed ${e.n} commits` : 'pushed a commit';
    case 'renamed': return 'changed the title';
    case 'labeled': return 'changed labels';
    case 'planning': return 'updated planning fields';
    case 'xref': return 'linked to this';
    case 'ci_failed': return 'reported a failure in a run you started';
    case 'other': return it.ty === 'release' ? 'published this release' : 'reported new activity';
    case 'security': return it.st ? `found a ${it.st} severity vulnerability` : 'found a vulnerable dependency';
  }
  return 'updated this';
}
function plain(s) {
  return (s || '').replace(/```[\s\S]*?(```|$)/g, ' [code] ').replace(/<\/?[a-z][^>]*(>|$)/gi, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '[image] ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').split('\n').filter(l => !/^\s*(>|\|?[-:| ]+\|?\s*$)/.test(l)).map(l => l.replace(/^\s*#+\s/, '')).join(' ').replace(/[*`|]+|\b_|_\b/g, '').replace(/\s+/g, ' ').trim();
}
function quoteOf(it, e, me) {
  let s = plain(e.x);
  if (!s && e.il?.length) s = plain(e.il[0].x);
  if (!s && ['opened_issue', 'opened_pr', 'review_requested', 'assigned', 'ready'].includes(e.k)) s = plain(it.b);
  // a mention deep in a long comment: quote the part that names me
  if (me) {
    const near = [s, ...(e.il || []).map(c => plain(c.x)), plain(it.b)].map(t => [t, t.toLowerCase().indexOf('@' + me.toLowerCase())]).find(x => x[1] >= 0);
    if (near) s = near[1] > 50 ? '… ' + near[0].slice(near[0].indexOf(' ', near[1] - 40) + 1) : near[0];
  }
  return s.slice(0, 260);
}
/* What else happened, in words, never as a bare number. */
function also(v, me) {
  const rest = v.show.filter(h => h.e !== v.lead.e), by = {};
  for (const h of rest) (by[h.e.k] ??= []).push(h.e);
  const names = es => { const n = [...new Set(es.map(e => e.w))]; return n.length > 2 ? `${n[0]}, ${n[1]} and ${n.length - 2} other${n.length > 3 ? 's' : ''}` : n.join(' and '); };
  const word = { comment: ['comment', 'comments'], review_comment: ['code review', 'code reviews'], approved: ['approval', 'approvals'], changes_requested: ['request for changes', 'requests for changes'] };
  const out = [];
  for (const [k, w] of Object.entries(word)) if (by[k]) out.push(`${by[k].length} ${v.lead.by === k || (k === 'comment' && v.lead.e?.k === 'comment') ? 'more ' : ''}${w[by[k].length > 1 ? 1 : 0]} from ${names(by[k])}`);
  if (by.commits) { const n = by.commits.reduce((a, e) => a + (e.n || 1), 0); out.push(`${n} new commit${n > 1 ? 's' : ''}`); }
  if (by.merged) out.push(`merged by ${by.merged[0].w}`);
  else if (by.closed) out.push(`closed by ${by.closed.at(-1).w}`);
  if (by.review_requested && !['review_requested'].includes(v.lead.by)) out.push(`${by.review_requested.at(-1).w} asked for your review`);
  return out;
}
const RELWORD = { author: 'you opened it', assignee: 'you’re assigned', reviewer: 'you were asked to review', reviewed: 'you reviewed it', commented: 'you commented', mentioned: 'you were mentioned' };

/* Snooze presets, 8 in the morning in the reader's own time zone. */
function snoozeTimes(now = new Date()) {
  const at = days => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 8);
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  // the same date next month, or that month's last day when it is shorter
  const month = new Date(now);
  month.setDate(1);
  month.setMonth(month.getMonth() + 1);
  month.setDate(Math.min(new Date(now).getDate(), new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()));
  month.setHours(8, 0, 0, 0);
  return [['Tomorrow', at(1)], ['In three days', at(3)], ['In seven days', at(7)], ['Next week', at(toMonday)], ['In one month', month]];
}
const iso = d => new Date(d).toISOString().replace(/\.\d+Z$/, 'Z');
if (typeof module !== 'undefined') module.exports = { KINDS, judge, levelFor, snoozeTimes, iso, also, repoKey, plain };
