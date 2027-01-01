# How it works

GitHub inbox is one Python program. It keeps a copy of your notifications, adds the comments behind them, and serves a page to your browser. This document is for people changing it.

## The parts

```
GitHub's API
     │
 github.py   makes the requests
     │
 feed.py     turns a notification into a thread: who did what, with the comments
     │       timeline.py reads the history of an issue or pull request for it
     │       references.py finds the issues and commits that a text refers to
     │       images.py finds where GitHub serves the images in it
     │
 engine.py   syncs, sends changes and fetches details
     │       sync.py decides what changed on which side
     │       replies.py sends comments, closes and reopens
     │       people.py finds whom you can mention
     │       reactions.py gets emoji reactions, and adds yours
     │
 inbox.py    holds the threads, what you did with them, and your rules
     │       store.py saves it all in one SQLite file
     │
 server.py   serves the page and its small API, to this computer only
     │       access.py decides who may use it
     │
 web/        the page: decides which items to show, where, and why
```

`cli.py` and `app.py` start all of this, and `instance.py` makes sure that only one copy runs for each data folder. `model.py` describes the data they pass around, and what the page receives. Everything is in [`src/github_inbox`](../src/github_inbox).

The Python side reports what happened in each thread. The page decides what that means to you: which rule lets an event in, which section a thread belongs to, and how its row reads. A rule therefore takes effect at once, without asking GitHub again.

## Getting notifications

GitHub's notifications list says little: a title, a reason and a time. For each thread that changed, the app then reads its timeline, its code comments, and for pull requests its checks and reviewers. That can take several requests, so the list is shown first and details fill in as they arrive. Threads that are already done get theirs only when you open them.

- **Checking for changes** uses a conditional request, which GitHub doesn't count against your hourly limit when nothing has changed. The app never asks more often than GitHub's `X-Poll-Interval` header allows. It also does a full sync every five minutes, in case that check misses something.
- **Limits**: background loading stops when fewer than 300 requests are left in the hour, because your other tools share the same limit.
- **Other kinds of notification**: failed workflow runs, releases and commits get their details from their own endpoints. For the rest, such as discussions, the row has only the title and reason.

### Comments that are left out

A thread shows the activity of the last 14 days, at most 60 events, and the last comment before that. Older comments and reviews are behind a line that says how many there are, at their place in the conversation. Without any, there is no such line.

Opening it takes no request to GitHub. The timeline has to be read from its start anyway, since GitHub lists it oldest first, so the app has already seen these comments. It saves them apart from the thread (`earlier` in the SQLite file), and the page asks for them with `GET /api/earlier`. The count and the comments come from the same read, so they agree. Threads saved by a version of the app that didn't do this get their line the next time their details are fetched, for example when you open them.

### Links to issues and commits

`#12` or `1a2b3c4` in a comment becomes a link, as on GitHub. The text alone doesn't say whether it should: `#12` may not exist, and `1234567` may be a number or a commit. Only GitHub knows what exists and what you may see.

Finding out takes no extra request. The app asks for texts with GitHub's own HTML beside them (the `full` media type). `references.py` takes from that HTML the links that GitHub made by itself, and drops the rest. The page still renders the Markdown and cleans it, then links the words and shortens the addresses that are among these references. So GitHub's HTML never reaches the page, and nothing is linked that GitHub doesn't link.

Threads saved by a version of the app that didn't do this get their links the next time their details are fetched, for example when you open them.

### Images

An image can't simply be loaded from the address in a comment:

- An image on another site would tell that site that you read the comment, and when.
- An image uploaded to GitHub needs a browser that is signed in to GitHub. The app's page is another site to GitHub, so its requests don't count as signed in.

GitHub's HTML, which the app gets anyway for the links above, has addresses without these problems. An image from elsewhere has GitHub's own copy of it, on `camo.githubusercontent.com`. An uploaded one has an address on `private-user-images.githubusercontent.com` that works without signing in, for about five minutes. `images.py` takes these addresses from the HTML, if they are on GitHub's own hosts. The page puts them in place of the matching ones in the Markdown. The security policy allows images from the same hosts only, and an image without such an address is a link.

The addresses that expire need some care:

- An image that has loaded stays in the page's memory, and redraws use the same element. So it needs its address only once, also when you leave the thread and come back.
- When an uploaded image doesn't load, the page asks the app to fetch the thread again (`POST /api/refresh` with `images: true`), which gives new addresses for all images in it. That takes the few requests that opening an old thread takes anyway. The app doesn't do it if it fetched the thread in the last minute, or is doing so already, and the page doesn't ask twice in 20 seconds for one image. Until the new address is here, and if it doesn't work either, there is a link.

So that the text doesn't move when an image arrives, the page reserves its size. GitHub writes the size into the text of most uploaded images. For others the page knows it after the first time, and remembers it in `sessionStorage` for when it loads again.

An image that is a file in a private repository stays a link. GitHub's HTML has no address for it that works without signing in, and getting it from the API would take a request for each.

## Syncing both ways

For each thread the app keeps two records:

- `SavedState`: what you did here
- `Known`: what GitHub was last known to say

Comparing them shows which side changed. If GitHub's answer now differs from what was known, the change was made on GitHub, and it is applied here. If your state goes further than what was known, the change was made here, and it is sent there. With only one record, the two cases would look the same. This logic is in `sync.py`, which has no network code, so it can be tested by itself.

A notification's `updated_at` serves as its version. The page sends the version that was on screen along with each action, so that Done covers only what you could see. Comparing versions also avoids relying on this computer's clock, which may not agree with GitHub's.

| Action          | Sent to GitHub as                                                   |
| --------------- | ------------------------------------------------------------------- |
| Done            | `DELETE /notifications/threads/{id}`                                |
| Read            | `PATCH /notifications/threads/{id}`                                 |
| Unsubscribe     | `PUT /notifications/threads/{id}/subscription` with `ignored: true` |
| Subscribe again | The same, with `ignored: false`                                     |

Some choices here aren't obvious:

- **Unsubscribe ignores the thread and doesn't delete the subscription.** In a repository you watch, a thread without a subscription still notifies you. An ignored one doesn't, until you comment or someone mentions you.
- **Snooze, unread and rules stay here.** GitHub's API can't snooze a thread or mark it unread. Rules only hide threads: marking them done on GitHub would lose them everywhere because of a display setting.
- **Unsubscribing on GitHub shows up late.** The notifications list doesn't include subscriptions, and asking takes one request per thread. The app asks about each thread every 12 hours.
- **Changes wait five seconds**, so that Undo can cancel them before GitHub hears about them. (`UNDO_SECONDS` is half a second more, for a click at the last moment.) Changes still waiting when you stop the app are sent then. If you undo after a thread was marked done on GitHub, it returns to this inbox only.
- **GitHub's list can lag behind a change.** For two minutes after sending one, the app doesn't take a contradiction in the list as a new change made on GitHub.

### Rules that must hold

A change to the sync code must keep these, and the tests check them:

1. A thread with activity that you haven't been shown is never marked done or read on GitHub. Before sending either, the app asks GitHub for the thread's version again, and if it is newer, syncs and sends nothing.
2. A change is sent once. What came from GitHub is never sent back to it.
3. A change that couldn't be sent is kept and tried again. If GitHub refuses it for good, the page says so and the change stays here only.
4. A snoozed thread stays until it comes back, even when it is older than the 14 days that the inbox covers.

## Comments, closing and reopening

Other people see these, and a comment can't be taken back once it has emailed them. So they don't go through the sync above, which repeats a change until it works. `replies.py` sends them, in a thread of its own so that a long sync doesn't hold them up.

Each issue or pull request has at most one reply, saved from the first letter you type. It has a stage:

- **draft**: you are writing it, or it couldn't be sent
- **waiting**: you sent it, and can undo that for five seconds
- **sending**: GitHub is being asked

When GitHub has it, the reply is deleted. If anything goes wrong, it becomes a draft again with the problem beside it, and only you can send it again.

| Action          | Sent to GitHub as                                                                 |
| --------------- | --------------------------------------------------------------------------------- |
| Comment         | `POST /repos/{owner}/{repo}/issues/{number}/comments`                             |
| Close or reopen | `PATCH /repos/{owner}/{repo}/issues/{number}`, with a `state_reason` for an issue |

A pull request has these addresses too. A change to this code must keep these rules, and the tests check them:

1. **A comment isn't posted twice.** GitHub can post one and fail to say so. The text and GitHub's time are therefore saved before each attempt. If the answer doesn't come, the app looks for a comment by you with that text since that time. If it can't find out, the page says that the comment may have been posted, and sending it again starts with the same search.
2. **A comment isn't lost.** The text is deleted only after GitHub has confirmed the comment or the app has found it there.
3. **Nothing is sent long after you asked.** If the app stops before a reply is sent, it is a draft the next time, because hours later it may be out of place.
4. **A comment goes before the closing that comes with it**, as on GitHub. If only the closing fails, only the closing is left to try again.
5. **A redirect isn't followed for a change.** Python would repeat the request as a GET, and its answer would look like success.

The page doesn't make you wait for any of this. `outcome.js` works out what a reply will make of its thread, and the page shows that instead: at once for a closing, so that the thread leaves the list, and after a second for the rest. What GitHub last said about the thread is kept beside it, so when a reply is undone or fails, the thread is back as it was. This follows from the replies that the server has, so it survives loading the page again.

You can go on typing while a comment is on its way. That text is saved apart from it, as `next`, and isn't sent. If the comment comes back, the box shows both. Closing just after commenting joins the two into one reply, and the time to undo starts again.

The page keeps the text box out of its redraws, so news from GitHub doesn't disturb your typing. It sends the draft to the server half a second after you stop typing, and when you leave the page.

What you do reaches the server in order, one change after the other. A reply that still waits for its turn when you leave the page is sent at once, or it would be lost. If you undo it before its turn, it never leaves the page.

### Suggesting whom to mention

Typing `@` lists the people in the thread first, from what the page already has. The others come from `GET /api/people`, which makes the app ask GitHub at the first `@` in a repository. `people.py` then keeps the answer in memory for a day, so a day of writing in one repository takes two or three requests:

- **People** come from GraphQL's `mentionableUsers`. REST has no such list, and gives names only one person at a time. GraphQL has a request limit of its own, so it is kept out of the count that background loading goes by. The app reads at most 500 people.
- **Teams** come from the organization, or for a private repository from the repository, because GitHub notifies only teams that can read it. If the login may not see them, they are left out.

A mention needs nothing special when it is sent: GitHub finds it in the text.

## Reactions

GitHub tells nobody about a reaction: there is no notification, and the thread's version stays the same. A saved copy would therefore grow old unnoticed, so the app doesn't save reactions. What it saves with each text is GitHub's `node_id` for it. The page asks `POST /api/reactions` for the reactions to the texts on the screen:

- when you open a thread, and when older comments or new ones appear in it
- when you come back to the page after a minute or more

`reactions.py` passes on only texts that are in that thread. It uses GraphQL, for two reasons: one request covers 50 texts with the names of who reacted, where REST takes one request for each text, and REST has no reactions to the summary of a review. The names stop at 20 for each emoji, and the count includes everyone. Texts saved by a version of the app that didn't have reactions get theirs the next time the thread's details are fetched, for example when you open it.

Your own reaction is sent at once with `addReaction` or `removeReaction`. It doesn't wait for Undo, as it notifies nobody and another click takes it back. It isn't saved and tried again either: if GitHub refuses it or can't be reached, the page shows the reactions as they were, says why, and asks GitHub what is there now. Both changes can safely be repeated, because they say what should be the case and not what to switch.

The page shows your reaction before GitHub has it. `reactions.js` ignores an answer about a text that was asked for before your latest change to it, since that answer may not have it. The line for reactions is there from the start, so the text doesn't move when they arrive.

## Keeping it private

The app holds text from private repositories and a login that can change them. It can also post under your name. So its local server is strict:

- It listens on `127.0.0.1` only, so other computers can't connect.
- It refuses requests with another `Host` header, which stops a website from reaching it through a domain name that points at your computer. It also refuses requests that another site's page sends, going by the `Origin` header.
- All data and every change need a key, which the page gets by signing in. The page's own files don't, because they are public code.
- The GitHub token stays in the Python program. The page never receives it. It is sent only over HTTPS, and never follows a redirect to another site.

Signing in works like this. The launcher opens an address that ends in a ticket, and the page trades that ticket for the key, which it sends with every request. A ticket works once and for 10 minutes, because other users of the computer may see the address in the list of running programs. The key isn't a cookie, because browsers send a cookie to every local web server, whatever its port. The key and the secret behind the tickets are new each time you start the app. Only the key outlives [a restart after a pull](#restarting-after-a-pull).

This has limits:

- Another user of the computer who is quick enough could use the ticket before your browser does. Your page then says that it isn't signed in.
- Programs that you run yourself can read the app's files and your `gh` login. The app can't protect you from those.
- On Windows, the files are private because of the folder they are in. A folder set with `GITHUB_INBOX_DATA` gets no protection from the app.

Comments are written by other people, so the page treats them as untrusted. DOMPurify cleans them, and a content security policy blocks scripts and any connection to other sites, apart from images on GitHub's own hosts. [Images on other sites](#images) come from GitHub's copy, or are links, because loading one from its own site would tell that site that you read the comment.

## Restarting after a pull

When the app runs from a git clone, it restarts by itself after a `git pull`. An installed copy doesn't watch anything. There are then two processes:

- The **reloader** (`reloader.py`) is what you started. It notices the pull and does little else.
- The **worker** (`worker.py`) is the app. The reloader replaces it, because Python can't swap the code of a running program.

`checkout.py` looks at which commit is checked out, not at the files. Git moves to the new commit only when it has written all files, so the app never starts from half a pull, and your own edits don't restart it. A pull that changes only documents doesn't either. Then:

1. The reloader installs the packages in `uv.lock`, and starts the new version once just to see that it loads. If either fails, the old worker stays, and the page and the terminal say so.
2. The old worker waits until no change can be undone any more, for at most 30 seconds. It then stops as it does with Ctrl+C, which sends what is left.
3. The reloader starts the new worker. If that stops at once after all, the reloader waits for the next pull.

What must outlive a worker stays with the reloader:

- **The lock**, so that no second copy starts in between.
- **The port.** Requests that arrive during a restart wait for the new worker. Letting go of the port would also let another user's program take it, and open pages would send it their key.
- **The page's key**, so that open pages stay signed in. The worker gets it through a pipe, so it is never on disk or in the list of running programs. The secret behind the tickets is new for each worker, because a worker doesn't know which tickets were used before it.

A worker that is stopping answers 503 and does nothing with the request, so the page can safely send it again. The page also learns which version of its files the server has. When that differs from its own, it loads again as soon as you aren't in the middle of something, and returns to the same place.

The reloader's own code stays as it was until you start the app again, so keep it small. If you change what the reloader and the worker expect of each other, raise `PROTOCOL` in `checkout.py`: a reloader from before the change then asks for a full restart.

## The page

The page asks the server for everything that changed since the version it has. The server holds that request until something does, so updates appear without polling. If the app restarts, the page notices and loads everything again.

### The columns

The list and the details are always both there, and the details are blank while no thread is open. Opening or closing a thread therefore moves nothing, and a row has only one layout. There are two exceptions:

- **In a window of up to 820 pixels** both don't fit, so a thread covers the list. This is the only place where the page depends on whether a thread is open: `#app.open` in `style.css`.
- **The rules** take the place of both, because no thread opens beside them.

In a window of up to 1180 pixels, the sidebar is behind a button to leave room for the two.

### The count on the tab's icon

The icon shows how many unread threads need you. There is a file for each count in `web/icons`, and the page points its `<link rel="icon">` at the right one. Drawing them in the page instead would need `data:` or `blob:` images in the security policy, which would then allow them in comments too.

The count is a badge in the corner, in front of the tray. Browsers show the icon 16 pixels wide, so the digits are fitted to whole pixels at that size. They are 9 pixels high, because 6 were too small to read. To change the look, edit `scripts/icons.mjs`, run `npm run icons`, and look at the result at that size.

### Going on to the next section

When you empty a section, the page goes on to the next. `sections.js` has their order, and `watchSection()` in `actions.js` decides whether you finished one. It compares the list before and after something that you do, and nothing else, so news from GitHub, a change to a rule or opening an empty section never moves you. Some choices here aren't obvious:

- **The first thread of the next section opens**, if you finished this one from an open thread. That is how it goes within a section too. If you finished it from the list, or the window is so narrow that a thread would cover the list, you get the list. The focus is then on the list and not on a row, so that pressing <kbd>e</kbd> once too often does nothing.
- **A comment keeps its thread open**, since you may want to go on reading. Only the list beside it moves on.
- **What the filter hides counts as left.** The list then says how many threads that is. The section that comes next, however, is one where the filter shows something.
- **Undo goes back** to the section, and to the thread if you had it open. If you went elsewhere in the meantime, it leaves you there.
- **It is a step in the history**, so Back leads to the section that you finished. It is empty, and you stay there.

### Back and forward

Sections, folders, repositories, searches, rules and open threads are steps in the browser's history. After each drawing, `history.js` compares what is on the screen with the entry the browser is at, and `places.js` decides what the difference means:

- **Going somewhere is a step**: another list, or a thread that you pick.
- **Passing by isn't.** Running through the list with <kbd>j</kbd> and <kbd>k</kbd> is one step, and so is typing a search. When a thread leaves and the next one opens by itself, that one takes its place in the history. Undo puts it back.
- **Closing a thread goes back** to the list it was opened from, so opening and closing threads leaves nothing behind. Forward opens it again.

Going back brings a place back as you left it: how far it was scrolled, and what had the focus. A list that was already in sight isn't moved. A thread that is done or snoozed by now still opens, with the button that brings it back. One that the app no longer has gives its list, and a message.

The address is always `/`, and the browser gets only a number for each entry. What a number means is in `sessionStorage`, which belongs to one tab. An address such as `/#owner/repo` would put the names of private repositories in the browser's history, which many browsers sync to other devices. The price is that a thread has no address to bookmark. The link with the ticket is replaced before anything else happens, so Back never returns to it.

Loading the page again, by hand or after a pull, uses the same entries. Opening the app with a new link starts afresh.

[The page's own README](../src/github_inbox/web/README.md) describes its code.
