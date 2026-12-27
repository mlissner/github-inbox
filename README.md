# GitHub inbox

A local inbox for your GitHub notifications. Each row says who did what and why it reached you, and quotes the comment that caused it. You can read the thread, mark it done, snooze it or unsubscribe without leaving the page, and choose which kinds of activity each repository may show you.

It runs on your own computer (macOS, Windows or Linux) and opens in your browser. It talks straight to GitHub: there is no other server.

## Install

You need [uv](https://docs.astral.sh/uv/getting-started/installation/) and GitHub's [command line tool](https://cli.github.com), signed in with `gh auth login`.

```
uv tool install https://github.com/mlissner/github-inbox/archive/refs/heads/main.zip
github-inbox
```

The second command starts the app and opens it in your browser. Leave it running, and stop it with Ctrl+C. If it is already running, the command only opens the page.

To update, run the install command again with `--reinstall --refresh` added. To remove it, run `uv tool uninstall github-inbox` and delete [its data folder](#your-data).

Install from the zip file as shown. `uv tool install git+https://…` fails with "mismatched algorithms", because uv can't yet fetch repositories that use Git's SHA-256 format.

### Options

| Option | What it does |
| --- | --- |
| `--port 9000` | Uses another port. The default is 8417 |
| `--no-browser` | Prints the address and doesn't open the browser |
| `--import FILE` | Brings in snoozes, unsubscribes and rules exported from another inbox |

### Using a token instead of `gh`

Set `GITHUB_INBOX_TOKEN` to a [classic personal access token](https://github.com/settings/tokens) with the `repo` scope. GitHub's notifications API doesn't accept fine-grained tokens.

## Use

The inbox has three sections, and **All** shows them together:

- **Needs you**: mentions, review requests, assignments, failed workflow runs that you started, and approvals or requested changes on your open pull requests.
- **Your threads**: other activity in threads that you opened, joined or are assigned to.
- **Watching**: everything else in your repositories.

What you can do with a thread:

- **Done** takes it out of the inbox until something new happens.
- **Snooze** takes it out until a time you pick. The presets come back at 8 in the morning.
- **Unsubscribe** keeps it quiet.

A mention, an assignment or a review request brings back a snoozed or unsubscribed thread early.

Press <kbd>?</kbd> in the page for the keyboard shortcuts.

### Rules

**Rules** in the sidebar decides which activity reaches the inbox. Set the defaults for all repositories, then pick a repository to make exceptions there. For most kinds of activity you choose between:

- **Every thread**
- **If I'm involved**: you opened it, are assigned, were asked to review, commented, or were mentioned
- **Only mine**: you opened it or are assigned
- **Off**

**Hidden by rules** lists what your rules keep out. Open a thread there to see which rule did it.

## What syncs with GitHub

The app checks GitHub about once a minute while it runs, and at once when you press Sync Now.

| Here | On GitHub |
| --- | --- |
| Done, read | The same, both ways |
| Unsubscribe, subscribe again | The same, both ways. Unsubscribing on GitHub can take up to 12 hours to show here |
| Snooze, mark unread, move back to the inbox | Stays here, because GitHub's API has no way to do these |
| Rules | Stay here. A thread that a rule hides is still in GitHub's own inbox |

Changes are sent about eight seconds after you make them, so that Undo works. A thread is never marked done or read on GitHub if it has activity that this page hasn't shown you yet.

The inbox covers the last 14 days. Snoozed threads stay until they come back.

[How it works](docs/how-it-works.md) explains the reasons behind these rules.

## Your data

Threads, rules and snoozes are kept on your computer, in a folder that only you can read:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/github-inbox` |
| Windows | `%LOCALAPPDATA%\github-inbox` |
| Linux | `~/.local/share/github-inbox` |

Set `GITHUB_INBOX_DATA` to use another folder. The data includes text from your private repositories. Your GitHub token isn't stored there and never reaches the page.

## If something goes wrong

- **"There isn't a login yet"**: run `gh auth login`, then start the app again.
- **"GitHub no longer accepts this login"**: run `gh auth login` in another terminal, then press Sync Now. The app doesn't need a restart.
- **The browser says to start GitHub inbox from your terminal**: this browser isn't signed in to the app. Run `github-inbox` again, which opens a page that is.
- **The port is used by another program**: choose another with `--port`.
- **A row shows only a title and a reason**: GitHub gives no more than that for some kinds of notification, such as discussions, and for threads your login can't read. Open it on GitHub for the rest.

For anything else, [open an issue](https://github.com/mlissner/github-inbox/issues). Please leave out text from private repositories.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). GitHub inbox is available under the [MIT license](LICENSE).
