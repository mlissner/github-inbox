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
     │
 engine.py   syncs, sends changes and fetches details
     │       sync.py decides what changed on which side
     │       replies.py sends comments, closes and reopens
     │
 inbox.py    holds the threads, what you did with them, and your rules
     │       store.py saves it all in one SQLite file
     │
 server.py   serves the page and its small API, to this computer only
     │       access.py decides who may use it
     │
 web/        the page: decides which items to show, where, and why
```

`cli.py` starts all of this, and `instance.py` makes sure that only one copy runs for each data folder. `model.py` describes the data they pass around, and what the page receives. Everything is in [`src/github_inbox`](../src/github_inbox).

The Python side reports what happened in each thread. The page decides what that means to you: which rule lets an event in, which section a thread belongs to, and how its row reads. A rule therefore takes effect at once, without asking GitHub again.

## Getting notifications

GitHub's notifications list says little: a title, a reason and a time. For each thread that changed, the app then reads its timeline, its code comments, and for pull requests its checks and reviewers. That can take several requests, so the list is shown first and details fill in as they arrive. Threads that are already done get theirs only when you open them.

- **Checking for changes** uses a conditional request, which GitHub doesn't count against your hourly limit when nothing has changed. The app never asks more often than GitHub's `X-Poll-Interval` header allows. It also does a full sync every five minutes, in case that check misses something.
- **Limits**: background loading stops when fewer than 300 requests are left in the hour, because your other tools share the same limit.
- **Other kinds of notification**: failed workflow runs, releases and commits get their details from their own endpoints. For the rest, such as discussions, the row has only the title and reason.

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
- **Changes wait eight seconds**, so that Undo can cancel them before GitHub hears about them. Changes still waiting when you stop the app are sent then. If you undo after a thread was marked done on GitHub, it returns to this inbox only.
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
- **waiting**: you sent it, and can undo that for eight seconds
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

The page keeps the text box out of its redraws, so news from GitHub doesn't disturb your typing. It sends the draft to the server half a second after you stop typing, and when you leave the page.

## Keeping it private

The app holds text from private repositories and a login that can change them. It can also post under your name. So its local server is strict:

- It listens on `127.0.0.1` only, so other computers can't connect.
- It refuses requests with another `Host` header, which stops a website from reaching it through a domain name that points at your computer. It also refuses requests that another site's page sends, going by the `Origin` header.
- All data and every change need a key, which the page gets by signing in. The page's own files don't, because they are public code.
- The GitHub token stays in the Python program. The page never receives it. It is sent only over HTTPS, and never follows a redirect to another site.

Signing in works like this. The launcher opens an address that ends in a ticket, and the page trades that ticket for the key, which it sends with every request. A ticket works once and for 10 minutes, because other users of the computer may see the address in the list of running programs. The key isn't a cookie, because browsers send a cookie to every local web server, whatever its port. The key and the secret behind the tickets are new each time the app starts.

This has limits:

- Another user of the computer who is quick enough could use the ticket before your browser does. Your page then says that it isn't signed in.
- Programs that you run yourself can read the app's files and your `gh` login. The app can't protect you from those.
- On Windows, the files are private because of the folder they are in. A folder set with `GITHUB_INBOX_DATA` gets no protection from the app.

Comments are written by other people, so the page treats them as untrusted. DOMPurify cleans them, and a content security policy blocks scripts and any connection to other sites, apart from GitHub's avatar images. Images in comments are shown as links, because loading one would tell its host that you read the comment.

## The page

The page asks the server for everything that changed since the version it has. The server holds that request until something does, so updates appear without polling. If the app restarts, the page notices and loads everything again.

[The page's own README](../src/github_inbox/web/README.md) describes its code.
