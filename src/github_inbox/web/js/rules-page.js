/**
 * The page where you choose which activity reaches the inbox.
 *
 * @import {Thread} from './types.js'
 * @import {Kind} from './rules.js'
 */
import { setRules } from './actions.js';
import { $, h, present } from './dom.js';
import { KINDS, kindsOf, levelFor, levelsOf } from './rules.js';
import { allThreads, redraw, state } from './state.js';
import { say } from './toast.js';
import { shortRepo } from './words.js';

export function drawRules() {
  const repo = state.ruleRepo;
  const threads = allThreads().filter((thread) => !repo || thread.item.repo === repo);
  const seen = countKinds(threads);
  $('top').replaceChildren();
  $('list').replaceChildren(
    h(
      'div',
      { class: 'rules' },
      h('h2', {}, 'Rules'),
      h(
        'p',
        {},
        repo
          ? 'These settings apply to this repository only. Anything you leave alone follows the defaults.'
          : 'Choose which activity reaches your inbox. These defaults apply everywhere; pick a repository to override them there.',
      ),
      picker(repo, threads),
      KINDS.flatMap((kind, i) => [
        kind.group !== KINDS[i - 1]?.group && h('h3', {}, kind.group),
        rule(repo, kind, seen.get(kind.key) ?? 0),
      ]),
      h(
        'p',
        { class: 'legend' },
        '“If I’m involved” means you opened it, are assigned, were asked to review, commented, or were mentioned. “Only mine” means you opened it or are assigned.',
      ),
    ),
  );
}

/** How often each kind of activity occurs. @param {Thread[]} threads */
function countKinds(threads) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const event of threads.flatMap((thread) => thread.item.events)) {
    if (event.actor === state.status.login || event.context) continue;
    for (const kind of [...kindsOf(event), ...(event.bot ? ['bots'] : [])]) {
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }
  }
  return seen;
}

/** @param {string} repo */
const ownLevels = (repo) => state.rules.repos[repo] ?? {};
/** @param {string} repo */
const isCustom = (repo) => Object.values(ownLevels(repo)).some(Boolean);

/** @param {string} repo @param {Thread[]} threads */
function picker(repo, threads) {
  const select = h(
    'select',
    {
      'aria-label': 'Repository',
      data: { focus: 'rules:repo' },
      onchange: () => {
        state.ruleRepo = select.value;
        redraw();
      },
    },
    h('option', { value: '' }, 'All repositories (defaults)'),
    state.status.repos.map((name) =>
      h('option', { value: name }, isCustom(name) ? `${name}, customized` : name),
    ),
  );
  select.value = repo;
  const shown = threads.filter((thread) => thread.box !== 'filtered').length;
  return h(
    'div',
    { class: 'pick' },
    ...present([
      select,
      repo && isCustom(repo) && useDefaults(repo),
      h(
        'span',
        { class: 'effect' },
        'Over the last 14 days these rules show ',
        h('b', {}, shown),
        ` of ${threads.length} threads`,
      ),
    ]),
  );
}

/** @param {string} repo */
function useDefaults(repo) {
  const onclick = () => {
    const old = ownLevels(repo);
    setRules(repo, Object.fromEntries(Object.keys(old).map((kind) => [kind, ''])));
    say(`Back to the defaults for ${shortRepo(repo)}`, () => setRules(repo, old));
  };
  return h(
    'button',
    { class: 'btn', data: { focus: 'rules:defaults' }, onclick },
    'Use the defaults',
  );
}

/** @param {string} repo @param {Kind} kind @param {number} seen */
function rule(repo, kind, seen) {
  const level = levelFor(state.rules, repo, kind.key);
  const about = kind.about && `${kind.about}. `;
  return h(
    'div',
    { class: 'rule' },
    h(
      'div',
      {},
      h('b', {}, kind.name),
      h('span', {}, `${about}${seen || 'None'} in the last 14 days. `),
      repo !== '' &&
        Boolean(ownLevels(repo)[kind.key]) &&
        h(
          'button',
          { class: 'x', onclick: () => setRules(repo, { [kind.key]: '' }) },
          'Customized, use default',
        ),
    ),
    h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': kind.name },
      levelsOf(kind).map(([value, label]) =>
        h(
          'button',
          {
            'aria-pressed': String(value === level),
            data: { level: value, focus: `rule:${kind.key}:${value}` },
            onclick: () => setRules(repo, { [kind.key]: value }),
          },
          label,
        ),
      ),
    ),
  );
}
