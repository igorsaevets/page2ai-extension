// Page2AI e2e smoke test: loads the built extension into real Chrome,
// injects the extractor into a local test page using the exact two-step
// executeScript sequence the background uses, then asserts on the result the
// background cached in storage.session.
//
// Run:  npm i --no-save puppeteer-core
//       npx wxt build --mode e2e   (grants http://127.0.0.1/* so no gesture is needed)
//       node .e2e/e2e-smoke.mjs
//
// Requires Chrome 126+ (puppeteer enableExtensions uses CDP Extensions.loadUnpacked;
// the old --load-extension flag was removed from branded stable Chrome).

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

// WXT appends the non-production mode name to the output dir.
const EXT_PATH = path.resolve('.output/chrome-mv3-e2e');

// CHROME_PATH first so CI can point at whatever the runner installed; the
// Windows paths stay for local runs on the development machine.
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
].filter(Boolean);

const TEST_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Page2AI Test Fixture — Getting Started</title>
<meta name="description" content="Fixture page for the Page2AI e2e smoke test.">
<meta name="author" content="Igor Saevets">
<meta name="keywords" content="markdown, chrome-extension, RAG">
<meta property="og:title" content="Page2AI Test Fixture — OG Title Override">
<meta property="og:description" content="OG description differs from meta name=description.">
<meta property="og:image" content="https://example.com/og.png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Page2AI Docs">
<meta property="og:locale" content="en_US">
<meta property="article:published_time" content="2026-01-15T09:00:00Z">
<meta property="article:modified_time" content="2026-06-30T12:00:00Z">
<meta property="article:author" content="Igor Saevets">
<meta property="article:section" content="Documentation">
<meta property="article:tag" content="page2ai">
<meta property="article:tag" content="markdown">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://example.com/twitter.png">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Article","headline":"Getting Started","author":{"@type":"Person","name":"Jane Doe"},"datePublished":"2026-01-15T09:00:00Z"}
</script>
</head>
<body>
<main>
  <h1>Getting Started</h1>
  <p>Install <strong>Page2AI</strong> and convert <em>any</em> page. Read the
  <a href="https://example.com/docs">full documentation</a> for details.</p>

  <h2>Install</h2>
  <div role="tablist" aria-label="Package manager">
    <button role="tab" id="tab-npm" aria-selected="true" aria-controls="panel-npm">npm</button>
    <button role="tab" id="tab-pnpm" aria-selected="false" aria-controls="panel-pnpm">pnpm</button>
  </div>
  <div role="tabpanel" id="panel-npm" aria-labelledby="tab-npm">Run npm install page2ai to get started.</div>
  <div role="tabpanel" id="panel-pnpm" aria-labelledby="tab-pnpm" hidden>Run pnpm add page2ai PNPM-SECRET-MARKER.</div>

  <h2>Example</h2>
  <pre><code>const md = await extract(document);
console.log(md.length);</code></pre>

  <h2>Code Block Metadata</h2>
  <div class="code-wrapper">
    <div class="code-header"><span class="lang-label">Shell</span></div>
    <pre><code>curl -X POST https://api.example.com/v1</code></pre>
  </div>
  <div class="highlight">
    <div class="codeBlockTitle">config.json: Main configuration file</div>
    <pre><code class="language-json">{"key": "value"}</code></pre>
  </div>
  <div data-language="python">
    <pre><code>print("hello world")</code></pre>
  </div>

  <h2>Options</h2>
  <table>
    <thead><tr><th>Option</th><th>Default</th></tr></thead>
    <tbody>
      <tr><td>profile</td><td>auto</td></tr>
      <tr><td>lazyLoadMode</td><td>safe</td></tr>
    </tbody>
  </table>

  <details>
    <summary>Advanced notes</summary>
    <p>DETAILS-HIDDEN-CONTENT lives behind a closed details element.</p>
  </details>

  <blockquote><p><strong>Note:</strong> Markdown is the <a href="https://example.com/lingua">lingua franca</a> of LLMs.</p></blockquote>
  <ul><li>First point</li><li>Second point<ul><li>Nested point</li></ul></li></ul>

  <h2>.NET and dotfiles</h2>
  <p>The space stays before the .md twin; run <code>ls .</code> or <code>x = a ? b : c</code> as written.</p>
  <ul><li>.gitignore</li><li>./run.sh</li></ul>
  <p>See <a href="https://example.com/punct">the docs</a>. A <strong>Warning</strong>: the join space goes.</p>

  <h2>Pricing</h2>
  <table>
    <thead><tr><th>Model</th><th colspan="2">Cost per MTok</th><th>Context</th></tr></thead>
    <tbody>
      <tr><td>Spark 1.1</td><td>$1.25</td><td>$4.25</td><td>1M</td></tr>
    </tbody>
  </table>
</main>
<footer><a href="/docs/about">About</a></footer>
<script>
  const tabs = [['tab-npm','panel-npm'],['tab-pnpm','panel-pnpm']];
  for (const [tabId, panelId] of tabs) {
    document.getElementById(tabId).addEventListener('click', () => {
      for (const [t, p] of tabs) {
        document.getElementById(t).setAttribute('aria-selected', String(t === tabId));
        document.getElementById(p).hidden = p !== panelId;
      }
    });
  }
</script>
</body>
</html>`;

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
if (!existsSync(path.join(EXT_PATH, 'manifest.json'))) {
  console.error('FATAL: build output missing — run npx wxt build --mode e2e first');
  process.exit(2);
}

const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(TEST_HTML);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const pageUrl = `http://127.0.0.1:${port}/docs/getting-started`;
console.log(`test page: ${pageUrl}`);
console.log(`chrome:    ${chromePath}`);

async function launch(headless) {
  return puppeteer.launch({
    executablePath: chromePath,
    headless,
    // Pipe transport is reliable on Windows and dies on GitHub's Linux runners
    // with "Target.setDiscoverTargets: Target closed" the moment an extension is
    // loaded. WebSocket transport works on both, so only Windows keeps the pipe.
    pipe: process.platform === 'win32',
    enableExtensions: [EXT_PATH],
    args: [
      '--no-first-run',
      '--disable-features=ChromeWhatsNewUI',
      // CI containers run as root without a usable /dev/shm; both flags are
      // no-ops on a developer machine.
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });
}

let browser;
try {
  browser = await launch(true);
} catch (e) {
  console.warn(`headless launch failed (${e.message}); retrying headful`);
  browser = await launch(false);
}

try {
  const page = await browser.newPage();
  await page.goto(pageUrl, { waitUntil: 'load' });

  const swTarget = await browser.waitForTarget(
    (t) => t.type() === 'service_worker' && t.url().endsWith('background.js'),
    { timeout: 20000 },
  );
  const sw = await swTarget.worker();
  check('service worker target found', Boolean(sw), swTarget.url());

  const tabId = await sw.evaluate(async (prefix) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => (t.url || '').startsWith(prefix))?.id ?? null;
  }, `http://127.0.0.1:${port}/`);
  check('test tab visible from SW', tabId != null, `tabId=${tabId}`);
  if (tabId == null) throw new Error('no tab');

  // Same two-step injection the background performs.
  await sw.evaluate(async (tabId) => {
    globalThis.__e2eInjectError = null;
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (key, opts) => {
        globalThis[key] = opts;
      },
      // BL-134 (T419): the fixture has <button>npm</button> + <button>pnpm</button>,
      // neither matching the new default preferred list (python/ts/js). With the
      // new default 'preferred' mode Phase 2 would click nothing and leave the
      // pnpm panel's PNPM-SECRET-MARKER unread. The smoke still wants to prove
      // the full-click path works, so pass tabsMode:'all' explicitly here. A
      // preferred-mode assertion follows after the run.
      args: ['__page2aiOptions', { profile: 'auto', overrides: { tabsMode: 'all' } }],
    });
    chrome.scripting
      .executeScript({ target: { tabId }, files: ['/extractor.js'] })
      .catch((e) => {
        globalThis.__e2eInjectError = String(e && e.message ? e.message : e);
      });
  }, tabId);
  console.log('extractor injected, waiting for cached result…');

  let cached = null;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const injectError = await sw.evaluate(() => globalThis.__e2eInjectError ?? null);
    if (injectError) throw new Error(`injection failed: ${injectError}`);
    cached = await sw.evaluate(async (key) => {
      const stored = await chrome.storage.session.get(key);
      return stored[key] ?? null;
    }, `result:${tabId}`);
    if (cached) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  check('result cached in storage.session', Boolean(cached));
  if (!cached) throw new Error('no result within 90s');

  const { result } = cached;
  const md = result.markdown || '';
  check('status ok', result.status === 'ok', `status=${result.status}`);
  check('profile detected as docs (/docs/ path)', result.profile === 'docs', `profile=${result.profile}`);
  check('cached url matches', cached.url === pageUrl, cached.url);
  check('frontmatter has source', md.includes(`source: "${pageUrl}"`));
  check('frontmatter has og_title (differs from plain title)', md.includes('og_title: "Page2AI Test Fixture — OG Title Override"'));
  check('frontmatter has og_description', md.includes('og_description: "OG description differs from meta name=description."'));
  check('frontmatter has og_image', md.includes('og_image: "https://example.com/og.png"'));
  check('frontmatter has og_type', md.includes('og_type: "article"'));
  check('frontmatter has og_site_name', md.includes('og_site_name: "Page2AI Docs"'));
  check('frontmatter has og_locale', md.includes('og_locale: "en_US"'));
  check('frontmatter has twitter_card', md.includes('twitter_card: "summary_large_image"'));
  check('frontmatter has twitter_image (differs from og_image)', md.includes('twitter_image: "https://example.com/twitter.png"'));
  check('frontmatter has published date', md.includes('published: "2026-01-15T09:00:00Z"'));
  check('frontmatter has modified date', md.includes('modified: "2026-06-30T12:00:00Z"'));
  check('frontmatter has author (article:author preferred)', md.includes('author: "Igor Saevets"'));
  check('frontmatter has section', md.includes('section: "Documentation"'));
  check('frontmatter has keywords', md.includes('keywords: "markdown, chrome-extension, RAG"'));
  check('frontmatter has tags as YAML flow-sequence', md.includes('tags: ["page2ai", "markdown"]'));
  check('h1 rendered', md.includes('# Getting Started'));
  check('code fence rendered', md.includes('```'));
  check('code block lang from sibling label', md.includes('```shell'));
  check('code block title in fence info', md.includes('title="config.json: Main configuration file"'));
  check('code block lang from data-language attr', md.includes('```python'));
  check('table rendered', /\|\s*Option\s*\|/.test(md));
  check('link rendered', md.includes('](https://example.com/docs)'));
  check('hidden tab panel captured via click', md.includes('PNPM-SECRET-MARKER'));
  check('closed details content captured', md.includes('DETAILS-HIDDEN-CONTENT'));
  check('nested list rendered', md.includes('- Nested point'));
  check('blockquote preserves bold', md.includes('> ') && md.includes('**Note:**'));
  check('blockquote preserves link', md.includes('](https://example.com/lingua)'));
  // P2A-016: a space the page has before a token stays; the space the join puts before a mark goes.
  check('heading that starts with a dot', md.includes('\n## .NET and dotfiles\n'));
  check('space before a dotted word', md.includes('stays before the .md twin; run'));
  check('inline code keeps its spaces', md.includes('`ls .`') && md.includes('`x = a ? b : c`'));
  check('list items that start with a dot', md.includes('\n- .gitignore\n') && md.includes('\n- ./run.sh\n'));
  check('mark after a link or bold is joined', md.includes('[the docs](https://example.com/punct). A **Warning**: the'));
  check('table colspan expanded', (() => {
    const headerLine = md.split('\n').find(l => /\|\s*Model\s*\|/.test(l));
    return headerLine ? (headerLine.match(/\|/g) || []).length >= 5 : false;
  })());
  check('quality report present', Boolean(result.quality?.ratioStatus), result.quality?.ratioStatus);
  check('tabs captured count > 0', (result.tabsCaptured ?? 0) > 0, `tabsCaptured=${result.tabsCaptured}`);

  console.log('\n--- markdown head (first 60 lines) ---');
  console.log(md.split('\n').slice(0, 60).join('\n'));
  console.log('--- end ---\n');
  console.log(`markdown length: ${md.length} chars; filename: ${result.filename}`);

  // T176: the Agent Bridge checks the document its options call ran in (an injection reports it, Chrome 106+)
  // and the extractor runs only in a document where the options were staged. A documentIds pin alone is not
  // enough: with the back/forward cache on, Chrome 155 ran a pin on the previous document in the new one.
  const ran = await sw.evaluate(async (tabId) => {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => location.href });
    return { documentId: r?.documentId ?? null, href: r?.result ?? null };
  }, tabId);
  check('an injection reports the document it ran in',
    typeof ran.documentId === 'string' && ran.documentId.length > 0 && ran.href === pageUrl, JSON.stringify(ran));
  await page.goto(`${pageUrl}?moved`, { waitUntil: 'load' });
  const stale = await sw.evaluate(async ({ tabId, documentId }) => {
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId, documentIds: [documentId] }, func: () => location.href });
      return `ran in ${r?.result}`;
    } catch (e) {
      return `refused: ${e && e.message ? e.message : e}`;
    }
  }, { tabId, documentId: ran.documentId });
  console.log(`(platform) a documentIds pin on the previous document: ${stale}`);

  const key = `result:${tabId}`;
  await sw.evaluate(async (key) => {
    await chrome.storage.session.remove(key);
    globalThis.__e2eUnstaged = null;
    chrome.runtime.onMessage.addListener((m) => {
      if (m?.type === 'PAGE2AI_PROGRESS' && m.step === 'inject-error') globalThis.__e2eUnstaged = m.message;
    });
  }, key);
  await sw.evaluate(async (tabId) => {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['/extractor.js'] });
  }, tabId);
  let unstaged = null;
  for (const end = Date.now() + 20000; !unstaged && Date.now() < end;) {
    unstaged = await sw.evaluate(async (key) => globalThis.__e2eUnstaged ??
      ((await chrome.storage.session.get(key))[key] ? 'RESULT' : null), key);
    if (!unstaged) await new Promise((r) => setTimeout(r, 300));
  }
  check('the extractor does not run in a document where no options were staged',
    typeof unstaged === 'string' && unstaged !== 'RESULT' && /page changed/.test(unstaged), String(unstaged));

  // include_frontmatter false holds when the extractor crashes and falls back to the page text too
  // (a selector the DOM rejects makes it throw, as a broken page or a bad option would).
  await sw.evaluate(async (key) => chrome.storage.session.remove(key), key);
  await sw.evaluate(async (tabId) => {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (k, o) => {
        globalThis[k] = o;
      },
      args: ['__page2aiOptions', { profile: 'auto', overrides: { includeFrontmatter: false, skipSelectors: ['[[['] } }],
    });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['/extractor.js'] });
  }, tabId);
  let fallback = null;
  for (const end = Date.now() + 60000; !fallback && Date.now() < end;) {
    fallback = await sw.evaluate(async (key) => (await chrome.storage.session.get(key))[key] ?? null, key);
    if (!fallback) await new Promise((r) => setTimeout(r, 500));
  }
  const fb = fallback?.result ?? {};
  const fbMd = fb.markdown || '';
  check('a crash falls back to the page text',
    fb.status === 'fallback-after-crash' && fbMd.includes('AI: FALLBACK EXPORT START'), `status=${fb.status}`);
  check('include_frontmatter false: the fallback has no frontmatter either',
    !fbMd.startsWith('---') && !/^captured_at:/m.test(fbMd), JSON.stringify(fbMd.slice(0, 80)));

  // T178: a run the Agent Bridge started names itself in its result (bridgeRun, staged with the
  // options), a run the popup started does not; the bridge answers the agent with its own run only.
  // A crashing run (the bad selector above) is the quickest one.
  const runTags = await sw.evaluate(async (tabId) => {
    const seen = [];
    const on = (m, s) => {
      if (m?.type === 'PAGE2AI_RESULT' && s.tab?.id === tabId) seen.push(m.bridgeRun ?? null);
    };
    chrome.runtime.onMessage.addListener(on);
    const run = async (opts) => {
      const before = seen.length;
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (k, o) => {
          globalThis[k] = o;
        },
        args: ['__page2aiOptions', opts],
      });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['/extractor.js'] });
      for (let i = 0; i < 200 && seen.length === before; i++) await new Promise((r) => setTimeout(r, 100));
    };
    await run({ profile: 'auto', overrides: { skipSelectors: ['[[['] } });
    await run({ profile: 'auto', overrides: { skipSelectors: ['[[['] }, bridgeRun: 'smoke-run-7' });
    chrome.runtime.onMessage.removeListener(on);
    return seen;
  }, tabId);
  check('a bridge run carries its id in the result, a popup run none',
    JSON.stringify(runTags) === '[null,"smoke-run-7"]', JSON.stringify(runTags));
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
