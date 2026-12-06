// Page2AI e2e suite for a heading's self-link and a code frame's screen-reader label (P2A-103): the agent script (the
// extension's extractor, bundled by scripts/build-agent.mjs) on @page2ai/core's 33 shapes of P2A-095 (core's
// tests/node/heading-self-links.test.ts; fixtures exported in T315), each page read twice: with Starlight's sr-only
// CSS, which the real sites ship (the layout then shows a 1 px clipped box), and without any CSS (the class and the
// link's target are the only signs). 19 shapes are noise (the self-link of Starlight, Docusaurus, VitePress, MkDocs,
// Sphinx, Postmark, GitHub, Nextra, Docsy, Mintlify, Gatsby, rehype-autolink, AnchorJS, Bootstrap; Expressive Code's
// «Terminal window»): the heading or the code stays and the noise goes. 14 keep their text: a link holding the
// heading's words, an icon link's sr-only name, «opens in a new tab», a table caption, links to other places.
// Three more cases: the title dedupe of an H1 with a pilcrow, a code caption hidden by a class core does not know
// (only the layout shows it), and the same caption shown (it stays).
//
// Run:  npm i --no-save puppeteer-core
//       npm run build:agent
//       node .e2e/e2e-heading-links.mjs
// AGENT_FN=<path> runs the suite on another build (the negative control: 1.7.7 must fail it).

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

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

// Starlight's sr-only rule, and a frame label class of no framework (only the layout says it is hidden).
const SR_CSS = '<style>.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;' +
  'clip:rect(0,0,0,0);white-space:nowrap;border-width:0} .frame-label{position:absolute;width:1px;height:1px;' +
  'overflow:hidden;clip-path:inset(50%);white-space:nowrap}</style>';

const SHAPES = [
  {"name": "starlight-wrapper", "kind": "noise", "body": "<div class=\"sl-heading-wrapper level-h2\"><h2 id=\"key-findings\">Key findings</h2><a class=\"sl-anchor-link\" href=\"#key-findings\"><span aria-hidden=\"true\" class=\"sl-anchor-icon\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M0 0h16v16H0z\"></path></svg></span><span class=\"sr-only\">Section titled \u201cKey findings\u201d</span></a></div><p>Body.</p>", "want": ["## Key findings", "Body."], "not": ["Section titled", "#key-findings"]},
  {"name": "starlight-old-inside", "kind": "noise", "body": "<h2 id=\"setup\">Setup<a class=\"anchor-link\" href=\"#setup\"><span aria-hidden=\"true\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M0 0h16v16H0z\"></path></svg></span><span class=\"sr-only\">Section titled Setup</span></a></h2><p>Body.</p>", "want": ["## Setup", "Body."], "not": ["Section titled", "#setup"]},
  {"name": "docusaurus-hash-link", "kind": "noise", "body": "<h2 class=\"anchor anchorWithStickyNavbar_abc\" id=\"install\">Install<a href=\"#install\" class=\"hash-link\" aria-label=\"Direct link to Install\" title=\"Direct link to Install\">\u200b</a></h2><p>Body.</p>", "want": ["## Install", "Body."], "not": ["#install", "Direct link"]},
  {"name": "vitepress-header-anchor", "kind": "noise", "body": "<h2 id=\"usage\" tabindex=\"-1\">Usage <a class=\"header-anchor\" href=\"#usage\" aria-label=\"Permalink to &quot;Usage&quot;\">\u200b</a></h2><p>Body.</p>", "want": ["## Usage", "Body."], "not": ["#usage", "Permalink"]},
  {"name": "mkdocs-headerlink", "kind": "noise", "body": "<h2 id=\"config\">Config<a class=\"headerlink\" href=\"#config\" title=\"Permanent link\">\u00b6</a></h2><p>Body.</p>", "want": ["## Config", "Body."], "not": ["\u00b6", "#config"]},
  {"name": "sphinx-section-id", "kind": "noise", "body": "<section id=\"api\"><h2>API<a class=\"headerlink\" href=\"#api\" title=\"Link to this heading\">\u00b6</a></h2><p>Body.</p></section>", "want": ["## API", "Body."], "not": ["\u00b6", "#api"]},
  {"name": "sphinx-label-span", "kind": "noise", "body": "<section id=\"ansible\"><span id=\"mod-cc-ansible\"></span><h3>Ansible<a class=\"headerlink\" href=\"#ansible\" title=\"Permalink to this heading\">\u00b6</a></h3><p>Body.</p></section>", "want": ["### Ansible", "Body."], "not": ["\u00b6", "#ansible"]},
  {"name": "postmark-empty-span", "kind": "noise", "body": "<p>Intro.</p><span id=\"what-next\"></span><h2>What next? <a class=\"content-anchor\" href=\"#what-next\" aria-label=\"Direct link to What next?\">#</a></h2><p>Body.</p>", "want": ["## What next?", "Body."], "not": ["#what-next", "[#]"]},
  {"name": "sphinx-backref-and-pilcrow", "kind": "keep", "body": "<section id=\"coroutines\"><h2><a class=\"toc-backref\" href=\"#id2\" role=\"doc-backlink\">Coroutines</a><a class=\"headerlink\" href=\"#coroutines\" title=\"Link to this heading\">\u00b6</a></h2><p>Body.</p></section>", "want": ["## [Coroutines](https://example.test/#id2)", "Body."], "not": ["\u00b6", "#coroutines"]},
  {"name": "copy-anchor-button", "kind": "keep", "body": "<h2 id=\"o\"><a href=\"#o\">Overview</a><button aria-live=\"polite\"><svg></svg><span>Copy Anchor Link</span></button></h2><p>Body.</p>", "want": ["## [Overview](https://example.test/#o)"], "not": []},
  {"name": "github-readme", "kind": "noise", "body": "<div class=\"markdown-heading\" dir=\"auto\"><h2 tabindex=\"-1\" class=\"heading-element\" dir=\"auto\">Quick start</h2><a id=\"user-content-quick-start\" class=\"anchor\" aria-label=\"Permalink: Quick start\" href=\"#quick-start\"><svg class=\"octicon octicon-link\" viewBox=\"0 0 16 16\" width=\"16\" height=\"16\" aria-hidden=\"true\"><path d=\"M0 0\"></path></svg></a></div><p>Body.</p>", "want": ["## Quick start", "Body."], "not": ["#quick-start", "Permalink"]},
  {"name": "nextra-subheading", "kind": "noise", "body": "<h2 class=\"nx-font-semibold\" id=\"routing\">Routing<a href=\"#routing\" id=\"routing\" class=\"subheading-anchor\" aria-label=\"Permalink for this section\"></a></h2><p>Body.</p>", "want": ["## Routing", "Body."], "not": ["#routing", "Permalink"]},
  {"name": "docsy-self-link", "kind": "noise", "body": "<h2 id=\"overview\">Overview<a class=\"td-heading-self-link\" href=\"#overview\" aria-label=\"Heading self-link\"></a></h2><p>Body.</p>", "want": ["## Overview", "Body."], "not": ["#overview", "self-link"]},
  {"name": "mintlify-navigate", "kind": "noise", "body": "<h2 class=\"flex\" id=\"auth\"><div class=\"absolute\"><a href=\"#auth\" class=\"-ml-10\" aria-label=\"Navigate to header\">\u200b<div class=\"w-6\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M0 0h16v16H0z\"></path></svg></div></a></div><span class=\"cursor-pointer\">Authentication</span></h2><p>Body.</p>", "want": ["## Authentication", "Body."], "not": ["#auth", "Navigate to header"]},
  {"name": "gatsby-before", "kind": "noise", "body": "<h2 id=\"deploy\" style=\"position:relative;\"><a href=\"#deploy\" aria-label=\"deploy permalink\" class=\"anchor before\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M0 0h16v16H0z\"></path></svg></a>Deploy</h2><p>Body.</p>", "want": ["## Deploy", "Body."], "not": ["#deploy", "permalink"]},
  {"name": "rehype-autolink-prepend", "kind": "noise", "body": "<h2 id=\"faq\"><a aria-hidden=\"true\" tabindex=\"-1\" href=\"#faq\"><span class=\"icon icon-link\"></span></a>FAQ</h2><p>Body.</p>", "want": ["## FAQ", "Body."], "not": ["#faq"]},
  {"name": "anchorjs", "kind": "noise", "body": "<h2 id=\"notes\">Notes<a class=\"anchorjs-link \" aria-label=\"Anchor\" data-anchorjs-icon=\"\" href=\"#notes\" style=\"font: 1em / 1 anchorjs-icons; padding-left: 0.375em;\"></a></h2><p>Body.</p>", "want": ["## Notes", "Body."], "not": ["#notes", "Anchor"]},
  {"name": "bootstrap-anchor-link", "kind": "noise", "body": "<h2 id=\"examples\">Examples <a class=\"anchor-link\" href=\"#examples\" aria-label=\"Link to this section: Examples\"></a></h2><p>Body.</p>", "want": ["## Examples", "Body."], "not": ["#examples", "Link to this section"]},
  {"name": "hash-text-after", "kind": "noise", "body": "<h2 id=\"limits\">Limits <a class=\"anchor\" href=\"#limits\">#</a></h2><p>Body.</p>", "want": ["## Limits", "Body."], "not": ["#limits", "[#]"]},
  {"name": "fumadocs-wrap", "kind": "keep", "body": "<h2 class=\"flex scroll-m-28\" id=\"cli\"><a data-card=\"\" href=\"#cli\" class=\"peer\">CLI</a><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M0 0h16v16H0z\"></path></svg></h2><p>Body.</p>", "want": ["CLI", "Body."], "not": []},
  {"name": "rehype-autolink-wrap", "kind": "keep", "body": "<h2 id=\"why\"><a href=\"#why\">Why Page2AI</a></h2><p>Body.</p>", "want": ["Why Page2AI", "Body."], "not": []},
  {"name": "ec-terminal", "kind": "noise", "body": "<div class=\"expressive-code\"><figure class=\"frame is-terminal not-content\"><figcaption class=\"header\"><span class=\"title\"></span><span class=\"sr-only\">Terminal window</span></figcaption><pre data-language=\"bash\"><code><div class=\"ec-line\"><div class=\"code\"><span>npm install @page2ai/core</span></div></div></code></pre><div class=\"copy\"><button title=\"Copy to clipboard\" data-copied=\"Copied!\" data-code=\"npm install @page2ai/core\"><div></div></button></div></figure></div>", "want": ["npm install @page2ai/core"], "not": ["Terminal window"]},
  {"name": "ec-terminal-titled", "kind": "noise", "body": "<div class=\"expressive-code\"><figure class=\"frame is-terminal has-title not-content\"><figcaption class=\"header\"><span class=\"title\">Install the package</span><span class=\"sr-only\">Terminal window</span></figcaption><pre data-language=\"bash\"><code><div class=\"ec-line\"><div class=\"code\"><span>npm i x</span></div></div></code></pre></figure></div>", "want": ["Install the package", "npm i x"], "not": ["Terminal window"]},
  {"name": "ec-editor-titled", "kind": "keep", "body": "<div class=\"expressive-code\"><figure class=\"frame has-title not-content\"><figcaption class=\"header\"><span class=\"title\">src/index.ts</span></figcaption><pre data-language=\"ts\"><code><div class=\"ec-line\"><div class=\"code\"><span>export {};</span></div></div></code></pre></figure></div>", "want": ["src/index.ts", "export {};"], "not": []},
  {"name": "icon-link-sr-label", "kind": "keep", "body": "<p>Source: <a href=\"https://github.com/example/repo\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M0 0h16v16H0z\"></path></svg><span class=\"sr-only\">GitHub repository</span></a>.</p>", "want": ["[GitHub repository](https://github.com/example/repo)"], "not": []},
  {"name": "new-tab-note", "kind": "keep", "body": "<p>Read <a href=\"https://example.org/spec\" target=\"_blank\">the spec<span class=\"sr-only\"> (opens in a new tab)</span></a> first.</p>", "want": ["the spec", "opens in a new tab"], "not": []},
  {"name": "table-caption-sr", "kind": "keep", "body": "<table><caption class=\"sr-only\">Monthly prices</caption><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Free</td><td>$0</td></tr></tbody></table>", "want": ["Monthly prices", "Free"], "not": []},
  {"name": "heading-sr-suffix", "kind": "keep", "body": "<h2 id=\"price\">Price <span class=\"sr-only\">per month</span></h2><p>Body.</p>", "want": ["Price", "per month"], "not": []},
  {"name": "in-page-link-elsewhere", "kind": "keep", "body": "<p>See <a href=\"#key-findings\">Key findings</a> below.</p><h2 id=\"key-findings\">Key findings</h2><p>Body.</p>", "want": ["[Key findings](https://example.test/#key-findings)", "## Key findings"], "not": []},
  {"name": "heading-links-elsewhere", "kind": "keep", "body": "<h2 id=\"guide\"><a href=\"/guide/\">Guide</a></h2><p>Body.</p>", "want": ["[Guide](https://example.test/guide/)"], "not": []},
  {"name": "toc-list-in-content", "kind": "keep", "body": "<ul><li><a href=\"#a\">Part A</a></li><li><a href=\"#b\">Part B</a></li></ul><h2 id=\"a\">Part A</h2><p>A.</p><h2 id=\"b\">Part B</h2><p>B.</p>", "want": ["Part A](https://example.test/#a)", "Part B](https://example.test/#b)"], "not": []},
  {"name": "sr-only-heading-section", "kind": "keep", "body": "<h2 class=\"sr-only\">Release notes</h2><ul><li>Fixed X.</li></ul>", "want": ["Release notes", "Fixed X."], "not": []},
  {"name": "back-to-top", "kind": "keep", "body": "<h2 id=\"end\">The end <a href=\"#top\">Back to top</a></h2><p>Body.</p>", "want": ["The end", "Back to top"], "not": []}
];

const page = (body, css, title = 'T', h1 = '<h1>T</h1>') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${css ? SR_CSS : ''}</head>` +
  `<body><main>${h1}<p>Start.</p>${body}<p>End.</p></main></body></html>`;

const EXTRA = {
  // MkDocs puts the pilcrow in the H1 too: the title dedupe compares the heading's name without it.
  'title-pilcrow': { title: 'Config', h1: '<h1 id="config">Config<a class="headerlink" href="#config" title="Permanent link">\u00b6</a></h1>',
    body: '<p>Body of the configuration page.</p>' },
  // A caption hidden by a class core does not know: the extension sees the clipped box (CSS on) and drops it.
  'frame-label-layout': { body: '<figure><figcaption><span class="title"></span><span class="frame-label">Shell session</span></figcaption><pre data-language="bash"><code>ls -la</code></pre></figure>' },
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
  const u = new URL(req.url, 'http://127.0.0.1');
  const name = u.searchParams.get('s') || '';
  const css = u.searchParams.get('css') === '1';
  const shape = SHAPES.find((s) => s.name === name);
  const extra = EXTRA[name];
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (shape) res.end(page(shape.body, css));
  else if (extra) res.end(page(extra.body, css, extra.title, extra.h1));
  else { res.statusCode = 404; res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  pipe: process.platform === 'win32',
  args: ['--no-first-run', '--no-sandbox', '--disable-dev-shm-usage', '--lang=en-US', '--window-size=1366,900'],
  defaultViewport: { width: 1366, height: 900 },
});

// The whole Markdown and the part between «Start.» and «End.», with the page's address written as core's tests
// write it (https://example.test/), so the shapes' markers apply unchanged.
const extract = async (name, css) => {
  const own = `${base}/?s=${name}&css=${css ? 1 : 0}`;
  const tab = await browser.newPage();
  await tab.goto(own, { waitUntil: 'load' });
  const r = await tab.evaluate(`(${AGENT_FN})({})`);
  await tab.close();
  const md = String(r?.markdown || '').split(own).join('https://example.test/').split(`${base}/`).join('https://example.test/');
  const i = md.indexOf('Start.');
  const j = md.lastIndexOf('End.');
  return { md, part: i >= 0 && j > i ? md.slice(i + 6, j).trim() : '' };
};

try {
  for (const css of [true, false]) {
    for (const s of SHAPES) {
      const { part } = await extract(s.name, css);
      const missing = s.want.filter((w) => !part.includes(w));
      const present = s.not.filter((n) => part.includes(n));
      check(`${css ? 'css' : 'no css'} · ${s.kind} · ${s.name}`, part !== '' && !missing.length && !present.length,
        missing.length || present.length ? `missing ${JSON.stringify(missing)} present ${JSON.stringify(present)}: ${JSON.stringify(part.slice(0, 160))}` : '');
    }
  }
  for (const css of [true, false]) {
    const t = await extract('title-pilcrow', css);
    const h1s = t.md.split('\n').filter((l) => /^# /.test(l));
    check(`${css ? 'css' : 'no css'} · the H1 with a pilcrow is the title once, without the pilcrow`,
      h1s.length === 1 && h1s[0] === '# Config' && !t.md.includes('\u00b6'), JSON.stringify(h1s));
  }
  const on = await extract('frame-label-layout', true);
  check('css · a caption cut to a 1 px box over code is not the frame title', on.part.includes('ls -la') && !on.part.includes('Shell session'), JSON.stringify(on.part.slice(0, 160)));
  const off = await extract('frame-label-layout', false);
  check('no css · the same caption shown stays', off.part.includes('ls -la') && off.part.includes('Shell session'), JSON.stringify(off.part.slice(0, 160)));
} catch (e) {
  check('suite ran', false, String(e?.stack || e));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
