# GitHub inbox

A local inbox for your GitHub notifications. Each row says who did what and why it reached you, and quotes the comment that caused it. You can read the thread, comment on it, react to it, close it, mark it done, snooze it or unsubscribe without leaving the page, and choose which kinds of activity each repository may show you.

It runs on your own computer (macOS, Windows or Linux) and opens in your browser. It talks straight to GitHub: there is no other server.

## Install

You need [uv](https://docs.astral.sh/uv/getting-started/installation/) and GitHub's [command line tool](https://cli.github.com), signed in with `gh auth login`.

```
uv tool install https://github.com/mlissner/github-inbox/archive/refs/heads/main.zip
github-inbox
```

The second command starts the app and opens it in your browser. Leave it running, and stop it with Ctrl+C, which first sends your last changes to GitHub. If it is already running, the command only opens the page.

To update, run the install command again with `--reinstall --refresh` added. To remove it, run `uv tool uninstall github-inbox` and delete [its data folder](#your-data).

Install from the zip file as shown. `uv tool install git+https://…` fails with "mismatched algorithms", because uv can't yet fetch repositories that use Git's SHA-256 format.

### Run it from a git clone

To follow the newest code, run the app from a clone:

```
git clone https://github.com/mlissner/github-inbox
cd github-inbox
uv run github-inbox
```

Leave it running. After a `git pull` in that folder, the app restarts by itself within a few seconds, installs new packages if it needs any, and brings open pages up to date. You stay signed in, and the page comes back to the thread you had open. It first waits until you have stopped typing and Undo has passed, and sends changes that are still waiting. If the new version can't start, the one you had keeps running, and the page and the terminal say so.

This also works after `uv tool install --editable .` in the clone. It doesn't after `uv tool install .` or an install from the zip file, because those make a copy that `git pull` doesn't change.

### Options

| Option         | What it does                                                                       |
| -------------- | ---------------------------------------------------------------------------------- |
| `--port 9000`  | Uses another port. The default is 8417, and 0 picks a free one                     |
| `--no-browser` | Prints a link and doesn't open the browser. The link works once, within 10 minutes |
| `--no-reload`  | Doesn't restart after a `git pull`                                                 |
| `--version`    | Shows the version                                                                  |

### Using a token instead of `gh`

Set `GITHUB_INBOX_TOKEN` to a [classic personal access token](https://github.com/settings/tokens) with the `repo` scope. GitHub's notifications API doesn't accept fine-grained tokens.

## Use

The inbox has three sections, and **All** shows them together:

- **Needs you**: mentions, review requests, assignments, failed workflow runs that you started, and approvals or requested changes on your open pull requests.
- **Your threads**: other activity in threads that you opened, joined or are assigned to.
- **Watching**: everything else in your repositories.

When you finish the last thread in a section, the page moves on to the next one that has something in it, and after the last to **All**. If you had the finished thread open, the first one there opens. Undo brings you back. This happens only when you empty a section yourself, with Done, Snooze, Unsubscribe, a comment or by closing. A section isn't finished while the **PRs** or **Issues** filter hides threads in it, or while you search.

Threads open to the right of the list. In a narrow window, they cover it instead.

The icon of the browser tab shows how many unread threads are in **Needs you**, up to 99+. It covers the whole inbox, whatever you have filtered or searched for, and keeps up while you are in another tab.

**PRs** and **Issues**, above the list, show only pull requests or only issues. **Other** has the rest, such as releases, discussions and workflow runs, and is there when you have any. The filter works together with the sections, repositories, folders and search. The unread counts of the sections follow it, and those in the sidebar don't. When it hides threads, a line below the list says how many. The page remembers your choice in that browser.

An open thread shows its description and the activity of the last 14 days. If there are older comments, a line at their place says how many. Click it to read them there. This doesn't use up any of your GitHub request limit.

Images show in place. Click one to enlarge it. They load only from GitHub, which keeps copies of images from other sites, so no other site learns that you read a comment. An image that can't be loaded is a link. That includes image files in a private repository, which need a browser that is signed in to GitHub.

What you can do with a thread:

- **Done** takes it out of the inbox until something new happens.
- **Snooze** takes it out until a time you pick. The presets come back at 8 in the morning.
- **Unsubscribe** keeps it quiet.

In an issue or pull request, the box below the thread lets you:

- **Comment**, in Markdown. <kbd>r</kbd> goes to the box, and <kbd>Ctrl</kbd> or <kbd>⌘</kbd> with <kbd>Enter</kbd> sends. Type `@` for a list of people and teams to mention, found by username or name.
- **Close** it, or **Reopen** it. An issue closes as completed or as not planned. If there is text in the box, it is posted first.

These are posted on GitHub under your name. The page shows them as done after a second, and a thread that you close leaves the list at once. You can press Undo for five seconds, because GitHub hears about it only after that. Undo brings a closed thread back to its place, and so does a failure, with the reason. What you type is saved as a draft until you send it.

Below the description and each comment are its emoji **reactions**, with the names of the people who reacted. Click one to add yours to it, or to take yours back. The smiley beside them has all eight that GitHub allows, and when there isn't room for every name on the line, it lists the names too. Reactions go to GitHub at once, without Undo: click again to take one back.

A mention, an assignment or a review request brings back a snoozed or unsubscribed thread early.

Your browser's Back and Forward buttons move between the sections, folders, searches and threads you visited, and return to the same spot in the list. Reloading the page keeps your place.

Rest the mouse on a button to see its keyboard shortcut, or press <kbd>?</kbd> for all of them. A shortcut acts on the selected threads, or else on the open one. So the buttons in a row of the list show their keys only when the keys would act on that row.

### Rules

**Rules** in the sidebar decides which activity reaches the inbox. Set the defaults for all repositories, then pick a repository to make exceptions there. For most kinds of activity you choose between:

- **Every thread**
- **If I'm involved**: you opened it, are assigned, were asked to review, commented, or were mentioned
- **Only mine**: you opened it or are assigned
- **Off**

**Hidden by rules** lists what your rules keep out. Open a thread there to see which rule did it.

## What syncs with GitHub

The app checks GitHub about once a minute while it runs, and at once when you press Sync Now.

| Here                                        | On GitHub                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| Done, read                                  | The same, both ways                                                               |
| Unsubscribe, subscribe again                | The same, both ways. Unsubscribing on GitHub can take up to 12 hours to show here |
| Comment, close, reopen                      | The same, both ways                                                               |
| React, take a reaction back                 | The same, both ways. Those made on GitHub show when you open the thread           |
| Snooze, mark unread, move back to the inbox | Stays here, because GitHub's API has no way to do these                           |
| Rules                                       | Stay here. A thread that a rule hides is still in GitHub's own inbox              |

Changes are sent about five seconds after you make them, so that Undo works. If you undo a change after that, the thread returns to this inbox but stays done on GitHub, which has no way to take it back. A thread is never marked done or read on GitHub if it has activity that this page hasn't shown you yet.

A comment is never posted twice, and never sent by itself after a failure. If it can't be sent, the page says why and keeps your text, so you can send it again. The same goes for closing and reopening. If the app stops within those five seconds without having sent your comment, for example because the computer lost power, you find it as a draft next time.

The inbox covers the last 14 days. Snoozed threads stay until they come back, and threads with a draft until you send or delete it.

[How it works](docs/how-it-works.md) explains the reasons behind these rules.

## Your data

Threads, rules, snoozes and drafts are kept on your computer, in a folder that only you can read:

| System  | Folder                                       |
| ------- | -------------------------------------------- |
| macOS   | `~/Library/Application Support/github-inbox` |
| Windows | `%LOCALAPPDATA%\github-inbox`                |
| Linux   | `~/.local/share/github-inbox`                |

Set `GITHUB_INBOX_DATA` to use another folder. On Windows, choose one that other people who use the computer can't open, because the app doesn't protect it itself. The data includes text from your private repositories. Your GitHub token isn't stored there and never reaches the page.

## If something goes wrong

- **"GitHub no longer accepts this login"**: run `gh auth login` in another terminal, then press Sync Now. The app doesn't need a restart.
- **The page says it isn't signed in**: run `github-inbox` again, which opens a page that is. You need to do this for each browser, and in any page left open when you stop the app and start it again.
- **"You may not have permission for this"**: your GitHub account can't do that in this repository. Closing someone else's issue, for example, needs at least the triage role there. The text after it is GitHub's own explanation.
- **"GitHub didn't confirm your comment"**: the connection dropped before GitHub answered, so the comment may be there. Look at the thread. If you send the comment again, the app first checks whether it arrived.
- **Teams are missing from the `@` list**: your login may not be allowed to see them. Run `gh auth refresh -s read:org`, then start the app again. You can still type a team's name yourself.
- **"Port 8417 can't be used"**: another program has it. Choose another with `--port`.
- **The app didn't restart after a `git pull`**: it only does when the pull changed the app itself, and when it runs from that clone. If the terminal says that the update needs a full restart, press Ctrl+C and start it again.
- **A row shows only a title and a reason**: GitHub gives no more than that for some kinds of notification, such as discussions, and for threads your login can't read. Open it on GitHub for the rest.

For anything else, [open an issue](https://github.com/mlissner/github-inbox/issues). Please leave out text from private repositories.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). GitHub inbox is available under the [MIT license](LICENSE).
