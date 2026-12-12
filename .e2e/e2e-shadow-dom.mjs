// Page2AI e2e suite for content in open shadow roots (P2A-088): the agent script (the extension's extractor, bundled
// by scripts/build-agent.mjs) on fixture pages built from custom elements. The extractor reads the flat tree, the
// tree Chrome renders: a shadow host shows its shadow root, a <slot> shows what is assigned to it (or its fallback
// when nothing is), and a host's light child that no slot takes is not shown.
//
//  /inline   — shadow content where the inline renderer runs: menu links in <li> under a <nav> (the P2A-088 report:
//              1.7.10 printed an empty NAVIGATION block), a link and bold text in a <p>, a heading's text, a table
//              cell, a <dt>/<dd>, a link's label, a button's label, nested shadow roots, declarative shadow DOM.
//  /slots    — slotted light content in the order the slots give, fallback only when nothing is assigned, a slot
//              hidden by display:none hides what it carries, unslotted light children stay out, a list component
//              whose shadow <ul> shows slotted <li>s, an aria-hidden icon in a shadow root stays out.
//  /items    — a custom element in a list item that holds a paragraph and a code block (in its shadow root, or in
//              light DOM) is walked like a <div> wrapper: the paragraph on the bullet line, the code fenced below.
//              A custom element with role="button" stays a button.
//  /plain    — the same shapes without custom elements: the output these always had (the control).
//
// Run:  npm i --no-save puppeteer-core
//       npm run build:agent
//       node .e2e/e2e-shadow-dom.mjs

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

// AGENT_FN=<path> runs the suite on another build (the negative control: 1.7.10 must fail it).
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

// Each custom element gets an open shadow root with this markup (x-closed: a closed one).
const DEFS = `const D = {
  'x-item': '<a href="/m/{i}">Menu item {i}</a>',
  'x-chip': '<a href="/chip">Chip link</a> <b>chip bold</b>',
  'x-title': 'Shadow heading text',
  'x-cell': '<a href="/cell">Cell link</a>',
  'x-term': 'Term text',
  'x-def': 'Definition text',
  'x-label': 'Label in a shadow root',
  'x-blabel': 'Button label in a shadow root',
  'x-outer': '<span>Outer text</span> <x-inner></x-inner>',
  'x-inner': '<a href="/inner">Inner link</a>',
  'x-wrap': '<span>Prefix</span> <slot></slot> <span>Suffix</span>',
  'x-named': '<span>Head</span> <slot name="b"></slot> <slot name="a"></slot>',
  'x-card': '<h3>Card title</h3><slot></slot><p>Card footer</p>',
  'x-fb': '<slot>Fallback not shown</slot>',
  'x-fb2': '<slot>Fallback shown</slot>',
  'x-noslot': '<p>Shadow paragraph</p>',
  'x-hide': '<style>slot[name=x]{display:none}</style><slot name="x"></slot><slot></slot>',
  'x-list': '<ul><slot></slot></ul>',
  'x-deco': '<span aria-hidden="true">*</span><slot></slot>',
  'x-step': '<p>Step paragraph</p><pre><code>step line one\\nstep line two</code></pre>',
  'x-btn': '<p>Custom button label</p>',
  'x-table': '<table><tr><th>K</th><th>V</th></tr><tr><td>Row one</td><td>1</td></tr></table>',
};
for (const [n, h] of Object.entries(D)) {
  customElements.define(n, class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: 'open' }).innerHTML = h.replace(/\\{i\\}/g, this.dataset.i || '');
    }
  });
}`;

const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body><main><h1>${title}</h1>
<p>Fixture prose so that the extractor keeps the main region of this page as the content.</p>
${body}
<p>Closing paragraph of the fixture page, also prose, so the main region is long enough.</p></main>
<script src="/defs.js"></script></body></html>`;

const ROUTES = {
  '/inline': page('Inline shadow content', `<nav aria-label="Menu"><ul>
${[1, 2, 3].map((i) => `<li><x-item data-i="${i}"></x-item></li>`).join('')}</ul></nav>
<p>Before <x-chip></x-chip> after.</p>
<h2><x-title></x-title></h2>
<p>Section prose under the shadow heading.</p>
<table><tr><th>Name</th><th>Link</th></tr><tr><td>Row</td><td><x-cell></x-cell></td></tr></table>
<dl><dt><x-term></x-term></dt><dd><x-def></x-def></dd></dl>
<p>See <a href="/al"><x-label></x-label></a> here.</p>
<p>Press <button><x-blabel></x-blabel></button> now.</p>
<ul><li><x-outer></x-outer></li></ul>
<ul><li><x-dsd><template shadowrootmode="open"><a href="/dsd">Declarative link</a></template></x-dsd></li></ul>
<div><x-table></x-table></div>`),
  '/slots': page('Slotted content', `<ul><li><x-wrap><a href="/light">Light link</a></x-wrap></li></ul>
<ul><li><x-named><a slot="a" href="/a">A link</a><a slot="b" href="/b">B link</a></x-named></li></ul>
<div><x-card><p>Slotted paragraph</p></x-card></div>
<div><x-fb><p>Assigned paragraph</p></x-fb></div>
<div><x-fb2></x-fb2></div>
<div><x-noslot><p>Unslotted light paragraph</p></x-noslot></div>
<p><x-hide><span slot="x">Hidden slotted</span><span>Shown slotted</span></x-hide></p>
<x-list><li>List item one</li><li>List item two</li></x-list>
<ul><li><x-deco><a href="/deco">Deco link</a></x-deco></li></ul>`),
  '/items': page('Custom elements in list items', `<ol>
<li><x-step></x-step></li>
<li><x-box><p>Box paragraph</p><pre><code>box line one
box line two</code></pre></x-box></li>
</ol>
<ul><li><x-btn role="button"></x-btn></li></ul>`),
  '/plain': page('Plain light DOM', `<nav aria-label="Plain"><ul><li><a href="/p1">Plain one</a></li><li><a href="/p2">Plain two</a></li></ul></nav>
<p>Before <a href="/chip">a plain link</a> <b>plain bold</b> after.</p>
<ol><li><div><p>Plain paragraph</p><pre><code>plain line one
plain line two</code></pre></div></li></ol>
<table><tr><th>Name</th><th>Link</th></tr><tr><td>Row</td><td><a href="/cell">Plain cell</a></td></tr></table>`),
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
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p === '/defs.js') {
    res.setHeader('content-type', 'text/javascript; charset=utf-8');
    res.end(DEFS);
    return;
  }
  const route = ROUTES[p];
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

// The whole document, with the fixture server's origin written as http://H.
const extract = async (route) => {
  const tab = await browser.newPage();
  await tab.goto(base + route, { waitUntil: 'load' });
  const r = await tab.evaluate(`(${AGENT_FN})({})`);
  await tab.close();
  const md = String(r?.markdown || '').replaceAll(base, 'http://H');
  if (!md.includes('Fixture prose')) throw new Error(`${route}: the fixture text is not in the output`);
  return md;
};
const has = (md, line) => md.split('\n').includes(line);

try {
  const i = await extract('/inline');
  const nav = (i.match(/<!-- AI: NAVIGATION START: Menu -->([\s\S]*?)<!-- AI: NAVIGATION END -->/) || [])[1] || '';
  check('/inline: the menu links in shadow roots are in the NAVIGATION block', [1, 2, 3].every((n) => nav.split('\n').includes(`- [Menu item ${n}](http://H/m/${n})`)), nav.trim().replace(/\n/g, '\\n'));
  check('/inline: a shadow chip stays inside its sentence', has(i, 'Before [Chip link](http://H/chip) **chip bold** after.'));
  check('/inline: a heading takes its shadow text', has(i, '## Shadow heading text'));
  // Since 1.7.16 a cell keeps its links (P2A-137); until then it was its text, `| Row | Cell link |`.
  check('/inline: a table cell takes its shadow link', has(i, '| Row | [Cell link](http://H/cell) |'), (i.match(/^\| Row \|.*$/m) || [''])[0]);
  check('/inline: a <dt> and a <dd> take their shadow text', has(i, '**Term text**') && has(i, ': Definition text'));
  check('/inline: a link is named by the label in its shadow root', i.includes('[Label in a shadow root](http://H/al)'));
  check('/inline: a button is named by the label in its shadow root', i.includes('[Button: Button label in a shadow root]'));
  check('/inline: nested shadow roots in a list item', has(i, '- Outer text [Inner link](http://H/inner)'));
  check('/inline: a declarative shadow root in a list item', has(i, '- [Declarative link](http://H/dsd)'));
  check('/inline: a table in a shadow root keeps its rows', /^\|\s*Row one\s*\|\s*1\s*\|$/m.test(i));

  const s = await extract('/slots');
  check('/slots: a slotted link sits between the shadow text around its slot', has(s, '- Prefix [Light link](http://H/light) Suffix'));
  check('/slots: named slots set the order', has(s, '- Head [B link](http://H/b) [A link](http://H/a)'));
  const t = s.indexOf('### Card title');
  const p = s.indexOf('Slotted paragraph');
  const f = s.indexOf('Card footer');
  check('/slots: a slotted paragraph renders where its slot is, once', t >= 0 && p > t && f > p && s.split('Slotted paragraph').length === 2);
  check('/slots: the fallback of a slot with assigned content stays out', s.includes('Assigned paragraph') && !s.includes('Fallback not shown'));
  check('/slots: the fallback of a slot with nothing assigned is shown', s.includes('Fallback shown'));
  check('/slots: a light child that no slot takes stays out', s.includes('Shadow paragraph') && !s.includes('Unslotted light paragraph'));
  check('/slots: a slot hidden by display:none hides what it carries', s.includes('Shown slotted') && !s.includes('Hidden slotted'));
  check('/slots: a shadow <ul> shows the slotted items', has(s, '- List item one') && has(s, '- List item two'));
  check('/slots: an aria-hidden icon in a shadow root stays out', has(s, '- [Deco link](http://H/deco)'));

  const it = await extract('/items');
  check('/items: a shadow paragraph and code block in an item', /^1\. Step paragraph\n\n\s+```[^\n]*\n\s*step line one\n\s*step line two\n\s+```$/m.test(it), it.slice(it.indexOf('1.'), it.indexOf('1.') + 120).replace(/\n/g, '\\n'));
  check('/items: a light custom element wrapper in an item is walked like a <div>', /^2\. Box paragraph\n\n\s+```[^\n]*\n\s*box line one\n\s*box line two\n\s+```$/m.test(it));
  check('/items: a custom element with role="button" stays a button', has(it, '- [Button: Custom button label]'));

  const pl = await extract('/plain');
  check('/plain: plain nav links', has(pl, '- [Plain one](http://H/p1)') && has(pl, '- [Plain two](http://H/p2)'));
  check('/plain: a plain sentence', has(pl, 'Before [a plain link](http://H/chip) **plain bold** after.'));
  check('/plain: a <div> wrapper in an item', /^1\. Plain paragraph\n\n\s+```[^\n]*\n\s*plain line one\n\s*plain line two\n\s+```$/m.test(pl));
  check('/plain: a plain table cell keeps its link', has(pl, '| Row | [Plain cell](http://H/cell) |'), (pl.match(/^\| Row \|.*$/m) || [''])[0]);
} catch (e) {
  check('suite ran', false, String(e?.stack || e));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
