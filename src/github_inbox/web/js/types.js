/**
 * The shapes the page works with. Only types here: nothing runs.
 *
 * Names are short because the server sends hundreds of threads at once. feed.py makes
 * the items and is the authority on their fields.
 *
 * @typedef {object} CodeNote A review comment on a line of code.
 * @property {string} p Path of the file.
 * @property {number} [l] Line.
 * @property {string} x What it says, in Markdown.
 * @property {string} u Address on GitHub.
 * @property {string} [h] The lines of the diff it is about.
 *
 * @typedef {object} ThreadEvent Something that happened in a thread.
 * @property {string} k Kind: the key of a rule in rules.js, or "own".
 * @property {string} w Who did it. A login, or the plain name of a commit's author.
 * @property {string} at When, in ISO 8601 and UTC, like every time here.
 * @property {string} [x] Text, in Markdown.
 * @property {string} [u] Address on GitHub.
 * @property {number} [b] 1 when a bot did it.
 * @property {number | boolean} [m] It mentions you.
 * @property {string | null} [tm] The team it mentions.
 * @property {number} [rq] 1 when that team was asked for a review.
 * @property {number} [n] How many commits.
 * @property {CodeNote[]} [il] Comments on the code.
 * @property {number} [iln] How many of those there are on GitHub.
 * @property {number} [old] 1 when it is there for context, from before the window.
 *
 * @typedef {object} Item A thread as GitHub has it.
 * @property {string} i Id.
 * @property {string} r Repository, as owner/name.
 * @property {number} n Issue or pull request number, or 0.
 * @property {string} k Kind: issue, pr, ci, sec, or gh when only GitHub's title is known.
 * @property {string} [ty] GitHub's own word for the kind, when k is gh.
 * @property {string} t Title.
 * @property {string} url Address on GitHub.
 * @property {string} st State: open, draft, merged, closed, not planned, failed, or a severity.
 * @property {string} a Author.
 * @property {string} c Created.
 * @property {string} u Updated.
 * @property {string} b Description, in Markdown.
 * @property {string[]} rel How you are connected to it: author, assignee, reviewer...
 * @property {string} lm When you last acted in it.
 * @property {{n: string}[]} lb Labels.
 * @property {string[]} as Assignees.
 * @property {ThreadEvent[]} ev Oldest first.
 * @property {number} [more] How many earlier events were left out.
 * @property {number} [raw] 1 until the details arrive.
 * @property {number} [pend] 1 while your review is asked for.
 * @property {string[]} [rq] Who is asked for a review.
 * @property {number} [files]
 * @property {number} [add]
 * @property {number} [rem]
 * @property {number} [conf] 1 when there are merge conflicts.
 * @property {{s: string, f: string[]}} [ci] Checks: how they went, and which failed.
 *
 * @typedef {object} Mark What you did with a thread. Times, or '' when you didn't.
 * @property {string} [d] Marked done.
 * @property {string} [r] Read.
 * @property {string} [s] Snoozed until.
 * @property {string} [sa] Snoozed at.
 * @property {string} [x] Unsubscribed.
 * @property {number} [n] 1 when you marked it unread.
 *
 * @typedef {Record<string, string>} Levels A level for some of the kinds of activity.
 * @typedef {{def: Levels, repos: Record<string, Levels>}} Rules
 *
 * @typedef {{event: ThreadEvent, kind: string | null}} Hit An event and the rule that let it in.
 *
 * @typedef {object} Lead The one event that best explains why a thread is here.
 * @property {string | null} kind
 * @property {ThreadEvent | null} event
 * @property {string} who
 * @property {string} text What they did, to follow their name.
 * @property {string} quote
 *
 * @typedef {'inbox' | 'snoozed' | 'done' | 'unsub' | 'filtered'} Box
 * @typedef {'needs' | 'yours' | 'watching'} Tab
 *
 * @typedef {object} Thread An item with everything the page decided about it.
 * @property {Item} item
 * @property {Mark} mark
 * @property {Box} box
 * @property {Tab} tab
 * @property {Hit[]} shown The events that put it in its box.
 * @property {Lead} lead
 * @property {string} at The time to show and sort by.
 * @property {boolean} unread
 * @property {boolean} waiting Your review is still asked for.
 * @property {boolean} woke Its snooze ended.
 * @property {boolean} early Something aimed at you ended its snooze.
 *
 * @typedef {object} Meta
 * @property {string} me Your login.
 * @property {string} at Last sync.
 * @property {boolean} [syncing]
 * @property {number} [loading] How many threads are waiting for details.
 * @property {string} [warn]
 * @property {string[]} repos
 *
 * @typedef {object} Update The server's answer: everything, or what changed since a version.
 * @property {number} v Version.
 * @property {boolean} full
 * @property {Item[]} items
 * @property {string[]} gone
 * @property {Record<string, Mark>} threads
 * @property {Rules} rules
 * @property {{nav?: number, pane?: number}} layout
 * @property {Record<string, string>} pics Addresses of people's pictures.
 * @property {Meta} meta
 */

export {};
