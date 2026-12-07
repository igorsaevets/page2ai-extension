// Page2AI e2e suite for the YAML frontmatter (P2A-126): the agent script (the extension's extractor, bundled by
// scripts/build-agent.mjs) on fixture pages whose values hold what a double-quoted YAML scalar cannot carry raw.
// Each frontmatter block must parse with the `yaml` package as YAML 1.2 and as YAML 1.1, and each field must read
// back as the value the page holds, read the way lib/core/extractor.ts reads it (a lone surrogate as U+FFFD).
//
//  /plain, /quotes  — the control: ordinary values, written as before, line for line.
//  /bs-title        — a Windows path and a regex in the title: `\U` and `\q` made the block unparseable (1.7.8).
//  /bs-silent       — `C:\temp\new \x41 \u0041 \frac`: 1.7.8's block parsed, to a tab, a line feed, `A`, `A` and a
//                     form feed in place of the page's text.
//  /bs-trailing     — a title that ends with a backslash escaped the closing quote.
//  /controls-title  — a title set by script holding C0 and C1 controls, DEL, NUL, U+2028, U+2029, the byte-order
//                     mark, a lone surrogate and an emoji.
//  /controls-desc   — the same for the description (VT, FF, U+0008, U+001F, U+009F, U+FFFE, U+FFFF).
//  /meta-all        — backslashes and quotes in the OpenGraph, Twitter and article fields, keywords and tags.
//  /src?p=...       — backslashes in the page's address: the URL parser keeps them in the query (`source`,
//                     `canonical`).
//  /crash?p=...     — the frontmatter of the export after a crash: an invalid skip selector with a backslash makes
//                     the extractor throw, and the error message quotes it.
//
// Run:  npm i --no-save puppeteer-core yaml@2.9.1
//       npm run build:agent
//       node .e2e/e2e-frontmatter.mjs
// AGENT_FN=<path> runs the suite on another build (the negative control: 1.7.8 must fail it).
// No escape of a special character is written in this file: such characters are built with String.fromCharCode.

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';
import { parse as parseYaml } from 'yaml';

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

const BS = String.fromCharCode(92);
// A script in the page builds the string from code points, so the page holds characters HTML cannot carry raw.
const fromCodes = (codes) => `String.fromCharCode(${codes.join(',')})`;
const page = (title, head, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title}</title>${head}<script>${script}</script></head>
<body><main><h1>Fixture heading</h1>
<p>Fixture prose so that the extractor keeps the main region of this page as the content of the page.</p>
<p>Closing paragraph of the fixture page, also prose, so the main region is long enough to be kept.</p></main></body></html>`;

// SOH, ESC, DEL, NEL, LS, PS, BOM, NUL, a lone high surrogate, an emoji (a surrogate pair)
const TITLE_CODES = [84, 32, 1, 32, 27, 32, 127, 32, 0x85, 32, 0x2028, 32, 0x2029, 32, 0xfeff, 32, 0, 32, 0xd800, 32,
  0xd83d, 0xde00, 32, 69, 110, 100];
// VT, FF, BS (U+0008), US (U+001F), APC (U+009F), the noncharacters U+FFFE and U+FFFF
const DESC_CODES = [68, 32, 11, 32, 12, 32, 8, 32, 31, 32, 0x9f, 32, 0xfffe, 32, 0xffff, 32, 69, 110, 100];

const ROUTES = {
  '/plain': page('Plain fixture title', '<meta name="description" content="Plain description of the fixture.">'),
  '/quotes': page(`He said "hi" and 'bye'`, '<meta name="description" content="A &quot;quoted&quot; description.">'),
  '/bs-title': page(`C:${BS}Users${BS}Igor and Regex ${BS}q`, '<meta name="description" content="Plain.">'),
  '/bs-silent': page(`C:${BS}temp${BS}new ${BS}x41 ${BS}u0041 ${BS}frac{a}{b}`, '<meta name="description" content="Plain.">'),
  '/bs-trailing': page(`ends with a backslash ${BS}`, '<meta name="description" content="Plain.">'),
  '/controls-title': page('placeholder', '<meta name="description" content="Plain.">',
    `document.title = ${fromCodes(TITLE_CODES)};`),
  '/controls-desc': page('Control characters in the description', '<meta name="description" content="x">',
    `document.querySelector('meta[name=description]').setAttribute('content', ${fromCodes(DESC_CODES)});`),
  '/meta-all': page('Meta fields', `<meta name="description" content="Meta ${BS}d description.">
<meta property="og:title" content="OG C:${BS}path &quot;q&quot;">
<meta property="og:description" content="OG desc ${BS}d+">
<meta property="og:image" content="https://example.com/i.png?x=${BS}y">
<meta property="og:site_name" content="Site ${BS} Name">
<meta name="twitter:title" content="TW ${BS}t title">
<meta name="twitter:description" content="TW desc ${BS}n">
<meta property="article:author" content="Doe${BS}John">
<meta name="keywords" content="a${BS}b, c&quot;d">
<meta property="article:section" content="Sec${BS}tion">
<meta property="article:tag" content="tag${BS}one">
<meta property="article:tag" content="tag &quot;two&quot;">
<meta property="article:published_time" content="2026-01-01T00:00:00Z">`),
  '/src': page('Backslash in the address', `<meta name="description" content="Plain.">
<link rel="canonical" href="/canon?x=${BS}y">`),
  '/crash': page(`Crash C:${BS}Users${BS}Igor "q"`, '<meta name="description" content="Plain.">'),
};
const QUERY = `?p=C:${BS}Users${BS}x&q=${BS}d+`;
const BAD_SELECTOR = `[[[${BS}x`;

// The values the extension should write, read in the page the way lib/core/extractor.ts reads them.
const EXPECTED = () => {
  const NB = new RegExp(String.fromCharCode(160), 'g');
  const ci = (t) => (t || '').replace(NB, ' ').replace(/[ \t\r\n]+/g, ' ').trim();
  const meta = (sel) => ci(document.querySelector(sel)?.getAttribute('content') || '');
  const can = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
  const tags = [...document.querySelectorAll('meta[property="article:tag"]')].map((m) => ci(m.getAttribute('content')));
  const out = {
    title: ci(document.title),
    source: location.href,
    language: document.documentElement.lang || 'unknown',
    description: meta('meta[name="description"]'),
    canonical: can ? new URL(can, location.href).href : '',
    og_title: meta('meta[property="og:title"]'),
    og_description: meta('meta[property="og:description"]'),
    og_image: meta('meta[property="og:image"]'),
    og_site_name: meta('meta[property="og:site_name"]'),
    twitter_title: meta('meta[name="twitter:title"]'),
    twitter_description: meta('meta[name="twitter:description"]'),
    published: meta('meta[property="article:published_time"]'),
    author: meta('meta[property="article:author"]'),
    section: meta('meta[property="article:section"]'),
    keywords: meta('meta[name="keywords"]'),
    tags: tags.length ? tags : null,
  };
  for (const k of Object.keys(out)) if (out[k] === '' || out[k] === null) delete out[k];
  return out;
};

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`);
};
const wf = (v) => (Array.isArray(v) ? v.map(wf) : typeof v === 'string' ? v.toWellFormed() : v);
const same = (a, b) => JSON.stringify(wf(a)) === JSON.stringify(wf(b));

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

// The frontmatter block between the opening and the closing `---`, or null.
const extract = async (url, options = {}) => {
  const tab = await browser.newPage();
  await tab.goto(url, { waitUntil: 'load' });
  const expected = await tab.evaluate(EXPECTED);
  const r = await tab.evaluate(`(${AGENT_FN})(${JSON.stringify(options)})`);
  await tab.close();
  const md = String(r?.markdown || '');
  const end = md.indexOf('\n---\n', 4);
  return { fm: md.startsWith('---\n') && end > 0 ? md.slice(4, end + 1) : null, expected, status: r?.status };
};

// Parses the block as YAML 1.2 and 1.1; returns the documents, or the first error.
const parseBoth = (fm) => {
  try {
    return { v12: parseYaml(fm, { version: '1.2' }), v11: parseYaml(fm, { version: '1.1' }) };
  } catch (e) {
    return { error: String(e?.message || e).split('\n')[0].slice(0, 120) };
  }
};

try {
  for (const route of Object.keys(ROUTES).filter((r) => r !== '/crash')) {
    const url = base + route + (route === '/src' ? QUERY : '');
    const { fm, expected } = await extract(url);
    if (fm === null) {
      check(`${route}: the output opens with a frontmatter block`, false);
      continue;
    }
    const doc = parseBoth(fm);
    check(`${route}: the frontmatter parses as YAML 1.2 and 1.1`, !doc.error, doc.error);
    if (doc.error) continue;
    const wrong = Object.keys(expected).filter((k) => !same(doc.v12?.[k], expected[k]) || !same(doc.v11?.[k], expected[k]));
    check(`${route}: every field reads back as the page's value (${Object.keys(expected).length} fields)`, wrong.length === 0,
      wrong.map((k) => `${k}: ${JSON.stringify(doc.v12?.[k])} != ${JSON.stringify(expected[k])}`).join('; '));
    if (route === '/plain') {
      const lines = fm.split('\n');
      check('/plain: ordinary values are written as before, line for line',
        lines.includes('title: "Plain fixture title"') && lines.includes('description: "Plain description of the fixture."') &&
        lines.includes('language: "en"'), fm.slice(0, 160));
    }
    if (route === '/meta-all') {
      check('/meta-all: article tags are a flow sequence of the two tags', same(doc.v12?.tags, expected.tags), JSON.stringify(doc.v12?.tags));
    }
  }

  // The export after a crash writes its own frontmatter with the same writer.
  const crash = await extract(`${base}/crash${QUERY}`, { overrides: { skipSelectors: [BAD_SELECTOR] } });
  check('/crash: the invalid selector makes the extractor fall back', crash.status === 'fallback-after-crash', `status=${crash.status}`);
  const cd = crash.fm === null ? { error: 'no frontmatter' } : parseBoth(crash.fm);
  check('/crash: the fallback frontmatter parses as YAML 1.2 and 1.1', !cd.error, cd.error);
  if (!cd.error) {
    check('/crash: title and source read back as the page\'s values',
      same(cd.v12.title, crash.expected.title) && cd.v12.source === crash.expected.source && same(cd.v11.title, crash.expected.title),
      `title=${JSON.stringify(cd.v12.title)} source=${JSON.stringify(cd.v12.source)}`);
    check('/crash: the error message quotes the selector with its backslash',
      String(cd.v12.error_message).includes(BAD_SELECTOR) && cd.v12.status === 'fallback_export_after_crash',
      JSON.stringify(cd.v12.error_message));
  }
} catch (e) {
  check('suite ran', false, String(e?.stack || e));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed (${AGENT_FN_PATH})`);
process.exit(failed ? 1 : 0);
