// Page2AI e2e suite for <table> cells (P2A-137): the agent script (the extension's extractor, bundled by
// scripts/build-agent.mjs) on fixture pages.
//
//  /list   — a list of titles as a user's list page builds it: each title a link holding the title twice, one copy
//            hidden by CSS; an episode count split over spans (`0` `/` `12`); a border row in the header. Until 1.7.15
//            every title lost its link (a cell was its innerText) and the border row printed as `| | | | | |`.
//  /cells  — code, bold, a pipe, a <br> and a <div> in cells; an image as a link's content and an image alone; values
//            split over spans (`v1.2`); a row hidden with display: none, a cell hidden with visibility: hidden (its
//            column stays, empty) and one with display: none (it has no column, as on the page).
//            Also read with includeImages: false: an image's alt stays in its cell, as text.
//  /plain  — text-only tables: a caption, a bold header, a colspan and a table nested in a cell keep the lines they
//            had (the control).
//  /controls — what the first 1.7.16 build broke and the corpus A/B showed (each passed on 1.7.15): a <button> in a
//            header is its label, not `[Button: …]`; `UTI<span>&nbsp;</span>conformation` keeps its space; a link with
//            no text and no name (a vote arrow) stays out; two buttons side by side are two words; a <pre> keeps its
//            lines, one code span each, as @page2ai/core writes it.
//  /rows   — two rows that link to the same anchor (Cloudflare's limits table: the post-processing's link dedupe
//            dropped the second row whole once cells kept their links) and two cells with the same link in one row;
//            a <br> inside a link label is a space, not glued words (`outgoingconnections`); a logo (a link holding
//            only an image with no alt) stays out unless the link has a name, as in @page2ai/core (`[image](…)`);
//            Java's `split("\\|")` keeps its row (a pipe after two backslashes gets a third, for micromark).
//  /icons  — what the second build printed on the corpus: an icon-only button is its svg's <title> (1.7.15's
//            innerText), never its aria-label (`Additional model information` on every row); two logos side by side
//            (one hidden) are one name, an image and the next word are two words; a badge is its text, not
//            `[Badge: …]`; a <style> inside a span (Wikipedia's TemplateStyles) prints no CSS; an aria-hidden svg stays
//            out, one with an aria-label is that label.
//
// Run:  npm i --no-save puppeteer-core
//       npm run build:agent
//       node .e2e/e2e-tables.mjs

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

// AGENT_FN=<path> runs the suite on another build (the negative control: 1.7.15 must fail /list and /cells).
const AGENT_FN_PATH = path.resolve(process.env.AGENT_FN || '.output/agent/page2ai-agent.fn.js');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
].filter(Boolean);

const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>.name-en{display:none}</style></head>
<body><main><h1>${title}</h1>
<p>Fixture prose so that the extractor keeps the main region of this page as the content.</p>
${body}
<p>Closing paragraph of the fixture page, also prose, so the main region is long enough.</p></main></body></html>`;

const row = (n, slug, en, local, score, seen, total, kind) =>
  `<tr class="user_rate"><td class="index"><span>${n}</span></td><td class="name"><a class="tooltipped" href="/titles/${slug}"><span class="name-en">${en}</span><span class="name-local">${local}</span></a><span class="rewatches"></span><div class="rate-text"></div></td><td class="num"><span class="current-value">${score}</span></td><td class="num"><span class="current-value"><span>${seen}</span></span><span class="misc-value"><span class="b-separator inline">/</span>${total}</span></td><td class="num">${kind}</td></tr>`;

const ROUTES = {
  '/list': page('Watch list', `<table class="b-table list-lines"><thead><tr><th class="index">#</th><th class="name">Title</th><th class="num">Score</th><th class="num">Episodes</th><th class="num">Kind</th></tr>
<tr class="border"><th colspan="5"></th></tr></thead><tbody class="entries">
${row(1, '1583-alpha', 'Alpha original', 'Alpha local', '&ndash;', 0, 12, 'Series')}
${row(2, '61316-beta', 'Beta original', 'Beta local 4', 10, 3, 12, 'ONA')}
</tbody></table>`),
  '/cells': page('Mixed cells', `<table><thead><tr><th>User</th><th>Plan</th><th>Note</th></tr></thead><tbody>
<tr><td><a href="/u/abcd1234"><code>abcd1234</code></a></td><td><b>free</b></td><td>a | b<br>second line</td></tr>
<tr><td><a href="/u/ef56"><img src="/img/avatar-ef56.png" alt="avatar of ef56"></a></td><td><img src="/img/flag-fr.png" alt="France"></td><td><a href="/docs/start">docs</a> and <a href="/docs/faq">faq</a>.</td></tr>
<tr><td>v<span>1</span>.<span>2</span></td><td><code>npm i</code> <em>first</em></td><td><a href="/u/ef56">ef56</a><div>next line</div></td></tr>
<tr style="display:none"><td>hidden row</td><td>x</td><td>y</td></tr>
<tr><td>A</td><td style="visibility:hidden">secret value</td><td>C</td></tr>
<tr><td>D</td><td style="display:none">gone value</td><td>F</td></tr>
</tbody></table>`),
  '/plain': page('Plain tables', `<table><caption>Plans</caption><tr><th><b>Plan</b></th><th>Calls</th></tr><tr><td>Free</td><td>100</td></tr><tr><td colspan="2">Prices in USD</td></tr></table>
<table><tr><th>Name</th><th>Grid</th></tr><tr><td>Outer</td><td><table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table></td></tr></table>`),
  '/controls': page('Controls in cells', `<table><thead><tr><th><button type="button">Name</button></th><th>UTI<span>&nbsp;</span>conformation</th><th>Example</th></tr></thead><tbody>
<tr><td><a href="/vote?id=1&amp;how=up"><span class="arrow"></span></a> 42 points</td><td><button type="button">Agent</button><button type="button">Thinking</button></td><td><pre>Heading
=======

*em* text</pre></td></tr>
</tbody></table>`),
  '/rows': page('Limits', `<table><thead><tr><th>Feature</th><th>Free</th><th>Paid</th></tr></thead><tbody>
<tr><td>Number of <a href="#assets">Static Asset</a> files per version</td><td>20,000</td><td>100,000</td></tr>
<tr><td>Individual <a href="#assets">Static Asset</a> file size</td><td>25 MiB</td><td>25 MiB</td></tr>
<tr><td><a href="#conn">Simultaneous outgoing<br>connections/request</a></td><td><a href="#fn">Yes</a></td><td><a href="#fn">Yes</a></td></tr>
<tr><td><a href="/"><img src="/img/y18.svg" width="18" height="18"></a> <b>Site</b></td><td><a href="/wiki/File:Mark.svg"><img alt="" src="/img/mark.svg" width="20" height="12"></a></td><td><a href="/home" title="Home page"><img src="/img/home.svg" width="16" height="16"></a></td></tr>
<tr><td><code>split("&#92;&#92;|")</code></td><td>grep "a&#92;|b"</td><td>z</td></tr>
</tbody></table>`),
  '/icons': page('Models', `<table><thead><tr><th>Model</th><th>Capabilities</th><th>Status</th><th>Designed by</th></tr></thead><tbody>
<tr><td><button type="button" aria-label="Acme provider"><img alt="Acme" src="/img/acme-dark.svg" width="16" height="16"><img alt="Acme" src="/img/acme-light.svg" width="16" height="16" style="display:none"></button><a href="/models/a1">Model A1</a><button type="button" aria-label="Additional model information"><svg width="8" height="8" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle></svg></button></td><td><button type="button" aria-label="Agent capability: Can use tools"><svg width="14" height="7" viewBox="0 0 14 7"><title>Agent</title><path d="M0 0h14v7H0z"></path></svg></button><button type="button" aria-label="Thinking capability: Uses reasoning tokens"><svg width="14" height="7" viewBox="0 0 14 7"><title>Thinking</title><path d="M0 0h14v7H0z"></path></svg></button></td><td><span class="badge">unaffected</span></td><td><span class="mw-empty-elt"><style>.plainlist ul{line-height:inherit;list-style:none}</style></span><div class="plainlist"><ul><li>Jane Roe</li><li>John Doe</li></ul></div></td></tr>
<tr><td><img alt="Flag of France" src="/img/fr.svg" width="20" height="14">France</td><td><svg role="img" aria-label="Included" width="12" height="12"><path d="M0 0h12v12H0z"></path></svg></td><td><svg aria-hidden="true" width="12" height="12"><title>decor</title><path d="M0 0h12v12H0z"></path></svg>none</td><td>-</td></tr>
</tbody></table>`),
};

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chromePath) {
  console.error('FATAL: Chrome executable not found in standard locations');
  process.exit(2);
}
if (!existsSync(AGENT_FN_PATH)) {
  console.error(`FATAL: ${AGENT_FN_PATH} missing — run npm run build:agent first`);
  process.exit(2);
}
const AGENT_FN = readFileSync(AGENT_FN_PATH, 'utf8');

const server = createServer((req, res) => {
  const route = ROUTES[new URL(req.url, 'http://127.0.0.1').pathname];
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.statusCode = route ? 200 : 404;
  res.end(route || 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  pipe: process.platform === 'win32',
  args: ['--no-first-run', '--no-sandbox', '--disable-dev-shm-usage', '--lang=en-US'],
});

const extract = async (route, options = {}) => {
  const tab = await browser.newPage();
  await tab.goto(base + route, { waitUntil: 'load' });
  const r = await tab.evaluate(`(${AGENT_FN})(${JSON.stringify(options)})`);
  await tab.close();
  const md = String(r?.markdown || '');
  // The page body only: from the fixture's first prose line to its closing line.
  const start = md.indexOf('Fixture prose');
  const end = md.indexOf('Closing paragraph');
  return md.slice(start < 0 ? 0 : start, end < 0 ? md.length : end);
};
const tableLines = (md) => md.split('\n').filter((l) => l.startsWith('|'));

try {
  const l = await extract('/list');
  const ll = tableLines(l);
  check('list: each title is a link to its page, the episode count is `0/12`',
    ll.includes(`| 1 | [Alpha local](${base}/titles/1583-alpha) | – | 0/12 | Series |`), JSON.stringify(ll));
  check('list: the second row too', ll.includes(`| 2 | [Beta local 4](${base}/titles/61316-beta) | 10 | 3/12 | ONA |`));
  check('list: the header border row is not an empty row', !ll.some((x) => /^\|(?: +\|)+$/.test(x)));
  check('list: the hidden copy of a title stays out', !l.includes('Alpha original') && !l.includes('Beta original'));

  const c = await extract('/cells');
  const cl = tableLines(c);
  check('cells: a link keeps its target, bold its stars, a pipe its escape, a <br> its line',
    cl.includes(`| [abcd1234](${base}/u/abcd1234) | **free** | a \\| b<br>second line |`), JSON.stringify(cl));
  check('cells: an image is its alt (a linked avatar is a link named by it), links around a full stop keep it',
    cl.includes(`| [avatar of ef56](${base}/u/ef56) | France | [docs](${base}/docs/start) and [faq](${base}/docs/faq). |`));
  check('cells: values split over spans keep their spacing, code keeps its backticks, a <div> starts a line',
    cl.includes(`| v1.2 | \`npm i\` *first* | [ef56](${base}/u/ef56)<br>next line |`));
  check('cells: a row hidden with display: none stays out', !c.includes('hidden row'));
  check('cells: a cell with visibility: hidden keeps its column, empty', cl.includes('| A | | C |') && !c.includes('secret value'));
  check('cells: a cell with display: none has no column', cl.includes('| D | F | |') && !c.includes('gone value'));
  check('cells: no image Markdown inside a table', !cl.some((x) => x.includes('![')));

  const n = await extract('/cells', { overrides: { includeImages: false } });
  const nl = tableLines(n);
  check('cells, includeImages false: the alt stays in its cell as text',
    nl.includes(`| [avatar of ef56](${base}/u/ef56) | France | [docs](${base}/docs/start) and [faq](${base}/docs/faq). |`),
    JSON.stringify(nl));

  const p = await extract('/plain');
  const want = ['**Plans**', '', '| Plan | Calls |', '| --- | --- |', '| Free | 100 |', '| Prices in USD | |'].join('\n');
  check('plain: caption, bold header, colspan keep their lines (control)', p.includes(want), JSON.stringify(p.slice(0, 400)));
  check('plain: a table nested in a cell keeps one line per row (control)', tableLines(p).includes('| Outer | a b<br>c d |'),
    JSON.stringify(tableLines(p)));

  const k = await extract('/controls');
  const kl = tableLines(k);
  check('controls: a button in a header is its label, a &nbsp; between two words stays a space',
    kl.includes('| Name | UTI conformation | Example |'), JSON.stringify(kl));
  check('controls: a nameless link stays out, two buttons are two words, a <pre> keeps its lines as code spans',
    kl.includes('| 42 points | Agent Thinking | `Heading`<br>`=======`<br><br>`*em* text` |'), JSON.stringify(kl));
  check('controls: no `[Button:` and no `[link](` in a cell', !kl.some((x) => x.includes('[Button') || x.includes('[link](')));

  const r = await extract('/rows');
  const rl = tableLines(r);
  const u = `${base}/rows`;
  check('rows: two rows that link to the same anchor are both kept',
    rl.includes(`| Number of [Static Asset](${u}#assets) files per version | 20,000 | 100,000 |`) &&
      rl.includes(`| Individual [Static Asset](${u}#assets) file size | 25 MiB | 25 MiB |`), JSON.stringify(rl));
  check('rows: a <br> in a link label is a space; two cells with the same link keep both',
    rl.includes(`| [Simultaneous outgoing connections/request](${u}#conn) | [Yes](${u}#fn) | [Yes](${u}#fn) |`),
    JSON.stringify(rl));
  check('rows: a logo with no alt and no name stays out; a link named by its title keeps the name',
    rl.includes(`| **Site** | | [Home page](${base}/home) |`) && !rl.some((x) => x.includes('[image]')), JSON.stringify(rl));
  // A pipe after an even run of backslashes gets one more: micromark (remark, MDX) reads `\\|` as an escaped backslash
  // and a cell border, and the row loses its last cell. Text is otherwise written as the page has it.
  const B = String.fromCharCode(92);
  check('rows: a pipe after backslashes is escaped by an odd count; text keeps its backslashes',
    rl.includes('| `split("' + B + B + B + '|")` | grep "a' + B + '|b" | z |'), JSON.stringify(rl));

  const ic = await extract('/icons');
  const il = tableLines(ic);
  check('icons: an icon-only button is its svg title, not its aria-label; a hidden logo stays out; a badge is its text',
    il.includes(`| Acme [Model A1](${base}/models/a1) | Agent Thinking | unaffected | Jane Roe<br>John Doe |`),
    JSON.stringify(il));
  check('icons: an image and the next word are two words; an svg aria-label is its name; an aria-hidden svg stays out',
    il.includes('| Flag of France France | Included | none | - |'), JSON.stringify(il));
  check('icons: no CSS, no `[Badge:` and no aria-label of a button that shows nothing',
    !il.some((x) => /line-height|\[Badge|Additional model|capability:/.test(x)), JSON.stringify(il));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed (${path.basename(AGENT_FN_PATH)})`);
process.exit(failed ? 1 : 0);
