# Contributing

For anything larger than a small fix, please open an issue first. [How it works](docs/how-it-works.md) describes the parts of the app and the rules it must keep.

## Set up

You need [uv](https://docs.astral.sh/uv/getting-started/installation/), [Node](https://nodejs.org) 22 or later, and Git 2.30 or later. The repository uses Git's SHA-256 format, which older versions of Git, and some editors and tools with their own Git code, can't read.

```
git clone https://github.com/mlissner/github-inbox
cd github-inbox
npm ci
uv run pre-commit install
uv run github-inbox
```

Node is only for checking and testing the page, which is plain JavaScript with no build step: edit a file, start the app again and reload. People who install the app need only uv. Python packages are welcome where they make the app clearly better or simpler.

To keep your own inbox out of the way while you work, use another data folder and port:

```
GITHUB_INBOX_DATA=/tmp/inbox-dev uv run github-inbox --port 8500
```

The app restarts by itself when another commit is checked out, but not when you edit a file. After an edit to the Python, stop it and start it again.

This still uses your real GitHub login, so everything you do there is real too, comments included.

## Check your change

`uv run pre-commit install` needs running once. From then on, each commit formats the files in it and checks them for mistakes and type errors. If a commit stops because files were reformatted, add them and commit again.

To check everything at any time, and run the tests:

```
uv run pre-commit run --all-files
uv run python -m unittest discover tests
npm test
```

CI runs all of these, and runs the Python tests on Linux and Windows. After a merge, it also runs them on macOS, so check `main` then: a macOS bug shows up there first. The tools' versions come from `uv.lock` and `package-lock.json`, so they are the same everywhere. `uv run ruff format` and `npm run format` format the code without a commit.

Type checks must pass everywhere, tests included, without exceptions: no comments that silence an error, and no looser settings for one file. In Python, such comments are switched off. The page's types are written as JSDoc comments, which TypeScript checks without compiling anything.

## Tests

The Python tests run the app against `tests/fake_github.py`, a small stand-in for GitHub's API, so they need no network or login. If you change what is sent to GitHub or how its answers are read, add a test there that shows it.

Use made-up people and repositories in tests, issues and screenshots. Never paste real notifications: this repository is public, and yours may come from private ones.

## Libraries in the page

`src/github_inbox/web/vendor` has copies of [marked](https://github.com/markedjs/marked) and [DOMPurify](https://github.com/cure53/DOMPurify), which display GitHub comments, and the [Figtree](https://github.com/erikdkennedy/figtree) font. Don't edit them by hand. To update a library, change its version in `package.json`, then run:

```
npm install
npm run vendor
```

DOMPurify is what stops a comment from running code in the page, so take its updates promptly.
