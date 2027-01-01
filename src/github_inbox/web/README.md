# The page

Plain JavaScript modules that the browser loads as they are. There is no build step: edit a file, start the app again and reload. To run it with made-up threads, use the browser tests (`npm run test:page -- --ui`).

## How it works

`state.js` holds everything the page knows. Something changes the state, then calls `redraw()`, and the page is drawn again from the state. The parts of the page never change each other.

```
 server ── api.js ── connection.js ──> state.js ──> judge.js decides where each thread goes
   ^                     ^               │
   │                     │               └─ redraw() ─> nav.js, list.js, details.js, rules-page.js
   └──── changes ─── actions.js <──────── buttons, menus and keys ───────┘
```

| Files                                                                                    | What they do                                                                                     |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `rules.js`, `judge.js`, `marks.js`                                                       | Which events enter the inbox, where a thread goes, and what each action records. No page in here |
| `words.js`, `time.js`                                                                    | The sentences and times on the page. No page in here either                                      |
| `state.js`, `actions.js`                                                                 | What the page knows, and everything a person can do to it                                        |
| `kinds.js`                                                                               | The filter for pull requests, issues and the rest. No page in here                               |
| `sections.js`                                                                            | The sections of the inbox, and which comes after another. No page in here                        |
| `api.js`, `connection.js`                                                                | Requests and signing in; sending changes in order and waiting for news                           |
| `mentions.js`, `suggestions.js`                                                          | Whom to suggest after an @, with no page in it; and the list of them above the reply box         |
| `outcome.js`                                                                             | What a thread looks like once your reply has arrived, before it has. No page in here             |
| `replies.js`, `composer.js`                                                              | Drafts, comments, closing and reopening; and the box for them below the thread                   |
| `emoji.js`                                                                               | Reactions in words, and what a click makes of them. No page in here                              |
| `reactions.js`, `reaction-row.js`                                                        | Gets the reactions to the open thread and sends yours; and the line below a text that shows them |
| `earlier.js`                                                                             | Gets the comments that a thread leaves out, when you open them                                   |
| `nav.js`, `list.js`, `details.js`, `rules-page.js`                                       | One part of the page each                                                                        |
| `buttons.js`, `menus.js`, `popover.js`, `toast.js`, `status.js`, `people.js`, `icons.js` | Pieces those parts share                                                                         |
| `places.js`                                                                              | What counts as a place, and which steps Back takes back. No page in here                         |
| `history.js`                                                                             | Keeps the browser's history in step with the state, and brings back a place as you left it       |
| `renew.js`                                                                               | Loads the page again when the app has a newer one                                                |
| `tooltips.js`                                                                            | What a control does and its key, when the mouse rests on it                                      |
| `keyboard.js`, `columns.js`                                                              | Shortcuts, and the dividers between the columns                                                  |
| `markdown.js`                                                                            | Turns comments into HTML that is safe to show                                                    |
| `references.js`                                                                          | Which words in a text are an issue, pull request or commit. No page in here                      |
| `images.js`                                                                              | Which image of a text is which of those that GitHub serves. No page in here                      |
| `pictures.js`                                                                            | Loads those images, gets new addresses when they expire, and shows one larger                    |
| `tab-icon.js`                                                                            | Puts the number of unread threads that need you on the tab's icon, from `icons/`                 |
| `dom.js`                                                                                 | Makes elements, and keeps the keyboard focus through a redraw                                    |
| `types.js`                                                                               | The shapes of the data, for the type checker                                                     |

`main.js` starts it all. `vendor/` holds published libraries: change them with `npm run vendor`, never by hand.

## Rules to keep

- **Text from GitHub is untrusted.** Give it to `h()`, which only makes text, or to `markdown()`, which only lets through the tags and attributes it lists. Make links with `link()`, which refuses anything but web addresses. Never set `innerHTML`; the server's content security policy blocks it. Inline styles are blocked too, so use a class.
- **The reply box is the exception to redraws.** `composer.js` makes it once and then updates it, so that your cursor stays where it is.
- **Images outlive redraws.** `pictures.js` keeps their elements and puts them back, because their addresses may have expired by then.
- **A redraw replaces elements**, so give anything that can have the focus a `data-focus` name. That is how the focus finds its way back.
- **The history follows the state.** To go somewhere, change the state and call `redraw()`; never call `history` yourself. A new filter or view belongs in `PLACE` in `places.js`, and is then saved, compared and restored with the rest.
- **A count says what it counts**, a picture of a person has their name beside it, and every row says why it is there.
- **Icons are decoration.** A button with only an icon needs an `aria-label`, and `data-tip` to show its name.
- **A control with a shortcut shows it.** Give it `data-tip`, with what it does, and `data-key`. Don't add a `title`, or there are two tooltips.

## Tests

- `npm test` checks the modules that have no page in them, in a second.
- `npm run test:page` opens the page in Chromium against the app's real server, with made-up threads and no GitHub. Run `npx playwright install chromium` once before. `tests/page/comments.spec.js` attacks the page with hostile comments: add to it when you change `markdown.js`.
