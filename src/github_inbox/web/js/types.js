/**
 * The shapes the page works with. Only types here: nothing runs.
 *
 * The first part is what the server sends. model.py is the authority on it, and
 * explains the fields. Times are ISO 8601 text in UTC, and '' means "not set".
 *
 * @typedef {object} Reference An issue, pull request or commit that GitHub found in a text.
 * @property {string} text As GitHub shows it.
 * @property {string} url
 *
 * @typedef {object} Image An image in a text.
 * @property {string} source What the text shows.
 * @property {string} address Where GitHub serves it.
 *
 * @typedef {'THUMBS_UP' | 'THUMBS_DOWN' | 'LAUGH' | 'HOORAY' | 'CONFUSED' | 'HEART' | 'ROCKET' | 'EYES'} ReactionContent
 *
 * @typedef {object} ReactionGroup Everyone who reacted with one emoji.
 * @property {ReactionContent} content
 * @property {number} count
 * @property {boolean} mine Whether you are one of them.
 * @property {string[]} people The first of the others.
 *
 * @typedef {object} Reactions The reactions to one text.
 * @property {boolean} allowed Whether you may react.
 * @property {ReactionGroup[]} groups Only emoji that someone used.
 *
 * @typedef {object} CodeComment A comment on a line of code.
 * @property {string} path
 * @property {number | null} line
 * @property {string} text In Markdown, like every text here.
 * @property {string} [node_id] To ask for its reactions. Missing in what was saved long ago, as below.
 * @property {Reference[]} [references] Missing in what was saved long ago, here and below.
 * @property {Image[]} [images]
 * @property {string} url
 * @property {string} diff The lines it is about.
 *
 * @typedef {object} ThreadEvent Something that happened in a thread.
 * @property {string} kind The key of a rule in rules.js.
 * @property {string} actor A login, or the plain name of a commit's author.
 * @property {string} at
 * @property {string} text
 * @property {string} [node_id] Empty if there is no text that can have reactions.
 * @property {Reference[]} [references]
 * @property {Image[]} [images]
 * @property {string} url
 * @property {boolean} bot
 * @property {boolean} mentions_me
 * @property {string} team
 * @property {boolean} team_review
 * @property {CodeComment[]} code_comments
 * @property {number} code_comment_count
 * @property {number} commit_count
 * @property {boolean} context Older, and never a reason to notify.
 *
 * @typedef {object} Earlier The older comments and reviews that a thread leaves out.
 * @property {number} count
 * @property {number} bots How many of them are by bots.
 * @property {string} last_at They belong before anything later than this.
 *
 * @typedef {object} Pull
 * @property {boolean} review_requested From you, and still open.
 * @property {string[]} reviewers
 * @property {boolean} conflicts
 * @property {number} additions
 * @property {number} deletions
 * @property {number} files
 * @property {{state: 'passing' | 'failing' | 'running', failed: string[]} | null} checks
 *
 * @typedef {object} Item A thread as GitHub has it. model.py calls it Thread.
 * @property {string} id
 * @property {string} version What an action names to say what was on screen.
 * @property {boolean} loading The details are on their way.
 * @property {string} repo As owner/name.
 * @property {number | null} number
 * @property {'issue' | 'pull' | 'run' | 'release' | 'other'} kind
 * @property {string} subject GitHub's own word for the kind.
 * @property {string} title
 * @property {string} url
 * @property {string} state open, draft, merged, closed, not planned, failed or ''.
 * @property {string} author
 * @property {string} description
 * @property {string} [node_id] Of the issue or pull request.
 * @property {Reference[]} [references] In the description.
 * @property {Image[]} [images] In the description.
 * @property {string} created_at
 * @property {string} updated_at
 * @property {string} my_last_action_at
 * @property {string[]} relations How you are connected to it.
 * @property {string[]} labels
 * @property {string[]} assignees
 * @property {number} comment_count
 * @property {ThreadEvent[]} events Oldest first.
 * @property {number} omitted_events Other recent events that are left out.
 * @property {Earlier} earlier
 * @property {Pull | null} pull
 *
 * @typedef {object} Mark What you did with a thread. model.py calls it State.
 * @property {string} done_until Done, up to and including events at this time.
 * @property {string} read_until
 * @property {string} snoozed_until
 * @property {string} snoozed_at
 * @property {string} returned_at Back from a snooze, or moved back by hand.
 * @property {string} unsubscribed_at
 * @property {boolean} keep_unread
 *
 * @typedef {'' | 'completed' | 'not_planned' | 'close' | 'reopen'} Move
 *
 * @typedef {object} Reply What you are saying in a thread. model.py calls it ReplyView.
 * @property {string} text
 * @property {string} next What you wrote after sending that text.
 * @property {Move} move What it does besides commenting.
 * @property {'draft' | 'waiting' | 'sending'} stage It waits so that you can undo it.
 * @property {string} problem Why it wasn't sent.
 *
 * @typedef {object} Sent A reply that the server is holding for Undo or sending.
 * @property {string} at When, or the time of the latest event if that is later.
 * @property {boolean} shown Whether the page already shows it as done.
 *
 * @typedef {Record<string, string>} Levels A level for some of the kinds of activity.
 * @typedef {{defaults: Levels, repos: Record<string, Levels>}} Rules
 *
 * @typedef {object} Status
 * @property {string} login Yours.
 * @property {string} synced_at
 * @property {boolean} syncing
 * @property {number} loading How many threads are waiting for details.
 * @property {string} warning
 * @property {string} notice About the app itself.
 * @property {string[]} repos
 *
 * @typedef {{sidebar?: number, details?: number}} Layout Widths of the columns.
 *
 * @typedef {object} Update The server's answer: everything, or what changed since a version.
 * @property {number} version
 * @property {boolean} full
 * @property {Item[]} threads
 * @property {string[]} removed
 * @property {Record<string, Mark>} states
 * @property {Record<string, Reply>} replies All of them, always.
 * @property {Rules} rules
 * @property {Layout} layout
 * @property {Record<string, string>} avatars
 * @property {Status} status
 * @property {string} build The version of the page that the server has now.
 *
 * @typedef {{undo: number, states: Record<string, Mark>}} Acted The answer to an action.
 * @typedef {{version: number, reply: Reply | null}} Replied The answer to a change to a reply.
 *
 * @typedef {object} Mentionable A person or team that a comment can mention.
 * @property {string} handle What follows the @: a login, or organization/team.
 * @property {string} name May be ''.
 * @property {string} avatar May be ''.
 * @property {boolean} team
 *
 * What follows is the page's own.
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
 * @typedef {'' | 'pull' | 'issue' | 'other'} Kind What the filter shows; '' is everything.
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
 * @property {boolean} back It returned: its snooze ended, or you moved it.
 * @property {boolean} early Something aimed at you ended its snooze.
 *
 * @typedef {'opened' | 'step' | 'next'} Way How a thread came to be open: you picked it, you
 *   stepped to it with a key or Undo, or it was next when the one before it left.
 *
 * @typedef {{row: number, offset: number}} Spot The first row in sight, and where its top was;
 *   or row -1 and how far the list was scrolled.
 *
 * @typedef {object} Seen How a place looked when you left it.
 * @property {Spot} list How far the list was scrolled.
 * @property {number} thread The same for the open thread, in pixels.
 * @property {string} focus The data-focus name of what had the focus, or ''.
 * @property {number} limit How many rows the list showed.
 * @property {string} readBefore
 * @property {string[]} checked
 *
 * @typedef {object} Entry A step in the browser's history.
 * @property {import('./places.js').Place} place
 * @property {number} at Its position, to tell how far one is from another.
 * @property {number | null} home For a thread, the position of the list it was opened from.
 * @property {boolean} passing You came by, and didn't pick this thread.
 * @property {Seen | null} seen
 */

export {};
