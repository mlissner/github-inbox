// What a thread looks like once your reply has arrived, before it has.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../../src/github_inbox/web/js/judge.js';
import { afterReply } from '../../src/github_inbox/web/js/outcome.js';
import { before, event, inbox, item, ME, mark, NOW, pull, rules } from './sample.js';

/** @import {Item, Mark, Reply} from '../../src/github_inbox/web/js/types.js' */

/** @param {Item} it @param {Partial<Reply>} more @param {Mark} [did] */
function after(it, more, did = mark()) {
  /** @type {Reply} */
  const reply = {
    text: '',
    next: '',
    move: '',
    stage: 'waiting',
    problem: '',
    ...more,
  };
  const { item, mark: then } = afterReply(it, did, reply, ME, NOW);
  return judge(item, then, rules(), ME, NOW);
}

test('closing takes any thread out of the inbox', () => {
  for (const it of inbox(NOW)) {
    const move = it.kind === 'pull' ? 'close' : 'completed';
    assert.notEqual(after(it, { move }).box, 'inbox', it.title);
  }
});

test('neither a review you owe nor a snooze brings a closed thread back', () => {
  const asked = item({
    kind: 'pull',
    relations: ['reviewer'],
    events: [event('review_requested', before({ days: 5 }))],
    pull: pull({ review_requested: true }),
  });
  const snoozed = mark({
    snoozed_until: '2026-03-12T08:00:00Z',
    snoozed_at: before({ days: 1 }),
  });
  assert.equal(after(asked, { move: 'close' }, snoozed).box, 'done');
  const back = mark({ returned_at: before({ days: 1 }), keep_unread: true });
  assert.equal(after(asked, { move: 'close' }, back).box, 'done');
});

test('an unsubscribed thread stays in its folder', () => {
  const did = mark({ unsubscribed_at: NOW });
  assert.equal(after(inbox(NOW)[0], { move: 'completed' }, did).box, 'unsub');
});

test('the comment comes before the closing, and both are yours', () => {
  const [issue] = inbox(NOW);
  const { item: shown } = after(issue, { text: 'Fixed', move: 'not_planned' });
  assert.deepEqual(
    shown.events.slice(-2).map(({ kind, actor, text }) => [kind, actor, text]),
    [
      ['comment', ME, 'Fixed'],
      ['closed', ME, ''],
    ],
  );
  assert.equal(shown.state, 'not planned');
  assert.equal(issue.state, 'open', 'the thread itself is as it was');
});

test('reopening opens', () => {
  const { item: shown } = after(item({ state: 'closed' }), { move: 'reopen' });
  assert.deepEqual([shown.state, shown.events.at(-1)?.kind], ['open', 'reopened']);
});

test('a reply that has just arrived is not shown twice', () => {
  const [issue] = inbox(NOW);
  assert.equal(after(issue, { stage: 'sending' }).item, issue);
});
