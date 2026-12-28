// Comments come from anyone on GitHub. Nothing in one may run, load, or pass for the app.
import { event, inbox, ME } from '../js/sample.js';
import { expect, test } from './app.js';

const LABELS = 'Map labels overlap at low zoom';

/**
 * Opens a thread with this comment.
 *
 * @param {import('./app.js').App} app
 * @param {string} comment
 */
async function read(app, comment) {
  const [thread] = inbox();
  thread.description = '';
  thread.events = [
    event('comment', new Date().toISOString(), { mentions_me: true, text: comment }),
  ];
  await app.open({ threads: [thread] });
  await app.opener(LABELS).click();
  const shown = app.details.locator('.md');
  await expect(shown).toBeVisible();
  return shown;
}

test('nothing in a comment runs or loads', async ({ app }) => {
  app.mayRefuseStyles = true; // none may reach the page, which is checked below
  /** @type {string[]} */
  const outside = [];
  app.page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1')) outside.push(request.url());
  });
  app.page.on('dialog', (dialog) => {
    outside.push(`dialog: ${dialog.message()}`);
    dialog.dismiss();
  });
  const attacks = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<img src="https://tracker.example/pixel.png" alt="a chart">',
    '<img srcset="https://tracker.example/2.png 2x">',
    '<picture><source srcset="https://tracker.example/3.png"><img src="https://tracker.example/4.png"></picture>',
    '![md](https://tracker.example/5.png)',
    '<svg><script>alert(1)</script><image href="https://tracker.example/6.png"/></svg>',
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>',
    '<iframe src="https://tracker.example"></iframe>',
    '<video src="https://tracker.example/7.mp4" autoplay></video>',
    '<table background="https://tracker.example/8.png"><tr><td>cell</td></tr></table>',
    '<div style="background:url(https://tracker.example/9.png)">styled</div>',
    '<style>@import "https://tracker.example/10.css"; body { display: none }</style>',
    '<link rel="stylesheet" href="https://tracker.example/11.css">',
    '<meta http-equiv="refresh" content="0;url=https://tracker.example">',
    '<object data="https://tracker.example"></object><embed src="https://tracker.example">',
    '<details open ontoggle=alert(1)><summary>more</summary>text</details>',
    '<input type="image" src="https://tracker.example/12.png" onfocus=alert(1) autofocus>',
  ];
  const shown = await read(app, `${attacks.join('\n\n')}\n\nThe end.`);
  await expect(shown).toContainText('The end.');
  await app.page.waitForTimeout(300);
  expect(outside).toEqual([]);
  await expect(
    shown.locator(
      'script, style, img, svg, math, iframe, video, object, embed, link, meta, form',
    ),
  ).toHaveCount(0);
  const attributes = await shown.evaluate((element) =>
    [...element.querySelectorAll('*')].flatMap((child) => child.getAttributeNames()),
  );
  expect(
    attributes.filter((name) => name.startsWith('on') || name === 'style'),
  ).toEqual([]);
  await expect(shown.getByRole('link', { name: 'Image: a chart' })).toBeVisible();
});

test('links go only to web addresses, in a new tab', async ({ app }) => {
  const shown = await read(
    app,
    [
      '[good](https://example.com/a)',
      '[here](/acme/atlas/pull/2)',
      '[script](javascript:alert(1))',
      '<a href="java&#10;script:alert(1)">split</a>',
      '[data](data:text/html,<b>x</b>)',
      '[file](file:///etc/passwd)',
      '<a href="https://example.com/b" target="_self" ping="https://tracker.example">raw</a>',
      '<map><area href="https://example.com/c"></map>',
      '[![badge](https://example.com/b.svg)](https://example.com/d)',
    ].join('\n\n'),
  );
  const links = await shown
    .locator('a, area')
    .evaluateAll((found) =>
      found.map((a) => [
        a.textContent,
        a.getAttribute('href'),
        a.getAttribute('target'),
      ]),
    );
  expect(links).toEqual([
    ['good', 'https://example.com/a', '_blank'],
    ['here', 'https://github.com/acme/atlas/pull/2', '_blank'],
    ['raw', 'https://example.com/b', '_blank'],
    ['Image: badge', 'https://example.com/d', '_blank'],
  ]);
  await expect(shown.locator('a').first()).toHaveAttribute(
    'rel',
    'noopener noreferrer',
  );
  await expect(shown.locator('[ping]')).toHaveCount(0);
  await expect(shown).toContainText('script');
});

test('a comment cannot pass for a part of the app', async ({ app }) => {
  const shown = await read(
    app,
    `<div class="row" id="toast" data-id="acme/atlas#1" data-focus="nav:done" role="alert" tabindex="0">
<button class="btn main">Done</button><mark>@${ME}</mark>
<form action="https://evil.example"><input name="password"><select><option>x</option></select></form></div>`,
  );
  await expect(shown.locator('button, form, input, select, mark mark')).toHaveCount(0);
  await expect(
    shown.locator(
      '[class]:not(mark), [id], [data-id], [data-focus], [role], [tabindex]',
    ),
  ).toHaveCount(0);
});

test('ordinary Markdown looks right', async ({ app }) => {
  const shown = await read(
    app,
    [
      `Hi @${ME}, not @${ME}-too or me@${ME}. \`@${ME}\``,
      '- [x] done\n- [ ] open',
      '| a | b |\n|---|---|\n| 1 | 2 |',
      '```js\nlet a = "<b>";\n```',
      'one\ntwo',
      '~~old~~ **new**',
    ].join('\n\n'),
  );
  await expect(shown.locator('mark')).toHaveCount(1);
  await expect(shown.locator('a.mention')).toHaveText([`@${ME}-too`]);
  await expect(shown.getByRole('checkbox', { name: 'Finished' })).toBeDisabled();
  await expect(shown.getByRole('checkbox', { name: 'To do' })).not.toBeChecked();
  await expect(shown.getByRole('cell', { name: '2' })).toBeVisible();
  await expect(shown.locator('pre code')).toHaveText('let a = "<b>";\n');
  await expect(shown.locator('br')).toHaveCount(1);
  await expect(shown.locator('del')).toHaveText('old');
});

test('people and teams are linked where they are mentioned', async ({ app }) => {
  const shown = await read(
    app,
    [
      `Thanks @ben-okafor, @Cleo-Park. And @acme/maps, not @types/node.`,
      `\`@decorator\` me@ben-okafor.example [@ana-lopez](https://example.com) @${ME}`,
    ].join('\n\n'),
  );
  const links = await shown
    .locator('a.mention')
    .evaluateAll((found) => found.map((a) => [a.textContent, a.getAttribute('href')]));
  expect(links).toEqual([
    ['@ben-okafor', 'https://github.com/ben-okafor'],
    ['@Cleo-Park', 'https://github.com/Cleo-Park'],
    ['@acme/maps', 'https://github.com/orgs/acme/teams/maps'],
  ]);
  await expect(shown.locator('mark')).toHaveText(`@${ME}`);
});

test('names and titles are only ever text', async ({ app }) => {
  const [thread] = inbox();
  const html = '<img src=x onerror=alert(1)>';
  Object.assign(thread, {
    title: `Title ${html}`,
    author: 'constructor',
    labels: [html],
  });
  // a commit's author can have any name, also one that JavaScript objects know
  thread.events = [
    event('commits', new Date().toISOString(), { actor: 'constructor', text: html }),
    event('comment', new Date().toISOString(), {
      actor: '__proto__',
      text: html,
      mentions_me: true,
    }),
    event('labeled', new Date().toISOString(), { text: `Added ${html}` }),
  ];
  await app.open({ threads: [thread] });
  await app.opener('Title').click();
  await expect(app.details.getByRole('heading', { name: html })).toBeVisible();
  await expect(app.details).toContainText(`Labels: ${html}`);
  await expect(app.page.locator('img')).toHaveCount(0);
});
