# GitHub inbox

A local inbox for your GitHub notifications. Each row says who did what and why it reached you, with the comment that triggered it. You can read the whole thread, mark it done, snooze it or unsubscribe without leaving the page, and set rules for each kind of activity in each repository.

It runs on your own computer (Mac, Windows or Linux) and opens in your browser. It talks straight to GitHub: there is no other server.

## Install

You need [uv](https://docs.astral.sh/uv/getting-started/installation/) and GitHub's [command line tool](https://cli.github.com), signed in with `gh auth login`.

```
uv tool install https://github.com/mlissner/github-inbox/archive/refs/heads/main.zip
github-inbox
```

The second command starts the app and opens it in your browser. Leave it running, and stop it with Ctrl+C. To update, run the install command again with `--reinstall --refresh` added.

`github-inbox --help` lists the options. To use a token instead of the `gh` login, set `GITHUB_INBOX_TOKEN` to a classic personal access token with the `repo` scope. GitHub's notifications API doesn't accept fine-grained tokens.

## What syncs

The app checks GitHub about once a minute while it runs, and at once when you press Sync Now.

| Here                                        | On GitHub                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| Done, read                                  | The same, both ways                                                               |
| Unsubscribe, subscribe again                | The same, both ways. Unsubscribing on GitHub can take up to 12 hours to show here |
| Snooze, mark unread, move back to the inbox | Stays here, because GitHub's API has no way to do these                           |
| Rules                                       | Stay here. A thread that a rule hides is still in GitHub's own inbox              |

Changes are sent about eight seconds after you make them, so that Undo works. A thread is never marked done or read on GitHub if it has activity that this page hasn't shown you yet.

The inbox covers the last 14 days. Snoozed threads stay until they come back.

## Your data

Threads, rules and snoozes are kept in one SQLite file, readable only by you:

- Mac: `~/Library/Application Support/github-inbox`
- Windows: `%LOCALAPPDATA%\github-inbox`
- Linux: `~/.local/share/github-inbox`

It includes text from your private repositories. The GitHub token isn't stored there and never reaches the page. The page is served only to this computer, and only to a browser that the app opened.

## Development

```
uv run github-inbox
uv run python -m unittest discover tests
node tests/logic.test.js
```

The program uses only Python's standard library, and the page has no build step. `src/github_inbox/web/vendor` holds [marked](https://github.com/markedjs/marked), [DOMPurify](https://github.com/cure53/DOMPurify) and the [Figtree](https://github.com/erikdkennedy/figtree) font, with their licenses.
