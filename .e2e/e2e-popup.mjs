// Page2AI popup e2e: exercises the real user flow — toolbar click opens the
// popup, Extract runs against a fixture tab, the result renders, and a
// re-opened popup recovers the cached result from storage.session.
//
// Run:  npm i --no-save puppeteer-core
//       npx wxt build --mode e2e
//       node .e2e/e2e-popup.mjs

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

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
<head><meta charset="utf-8"><title>Page2AI Popup Fixture</title>
<meta name="description" content="Fixture for the popup e2e test."></head>
<body>
<main>
  <h1>Getting Started</h1>
  <p>Some <strong>content</strong> with a <a href="https://example.com/x">link</a>.</p>
  <pre><code>npm install page2ai</code></pre>
  <ul><li>Alpha</li><li>Beta</li></ul>
</main>
</body>
</html>`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chromePath || !existsSync(path.join(EXT_PATH, 'manifest.json'))) {
  console.error('FATAL: chrome or e2e build output missing');
  process.exit(2);
}

const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(TEST_HTML);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const pageUrl = `http://127.0.0.1:${port}/docs/popup-fixture`;

async function launch(headless) {
  return puppeteer.launch({
    executablePath: chromePath,
    headless,
    // As in e2e-smoke.mjs: the pipe transport dies on GitHub's Linux runners with «Target.setDiscoverTargets:
    // Target closed» once an extension is loaded (T365: this suite's first CI run), so only Windows keeps it.
    pipe: process.platform === 'win32',
    enableExtensions: [EXT_PATH],
    args: [
      '--no-first-run',
      '--disable-features=ChromeWhatsNewUI',
      // CI containers run as root without a usable /dev/shm; both flags are no-ops on a developer machine.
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

const openPopup = async (page, ext) => {
  await page.bringToFront();
  await page.triggerExtensionAction(ext);
  const target = await browser.waitForTarget(
    (t) => t.type() === 'page' && t.url().includes('popup.html'),
    { timeout: 10000 },
  );
  const popup = (await target.page()) ?? (await target.asPage());
  // Wait for async init() to finish (version filled + button state settled).
  await popup.waitForFunction(
    () => document.querySelector('#version')?.textContent?.startsWith('v'),
    { timeout: 5000 },
  );
  return popup;
};

try {
  const page = await browser.newPage();
  await page.goto(pageUrl, { waitUntil: 'load' });

  const extensions = await browser.extensions();
  const ext = [...extensions.values()][0];
  check('extension registered', Boolean(ext), ext?.id);

  // --- First popup: run a full extraction ---
  const popup = await openPopup(page, ext);
  check('popup opened', Boolean(popup), popup.url());

  const host = await popup.$eval('#page-host', (n) => n.textContent);
  check('popup shows page host', host === '127.0.0.1', `host=${host}`);

  // --- Footer: the GitHub link (BL-69, T365). A plain link: no script of ours runs on it. ---
  const gh = await popup.evaluate(() => {
    const a = document.querySelector('#github-link');
    if (!a) return null;
    const r = a.getBoundingClientRect();
    const fr = a.closest('footer').getBoundingClientRect();
    return {
      href: a.href, target: a.target, rel: a.rel, text: a.textContent.replace(/\s+/g, ' ').trim(),
      visible: r.width > 0 && r.height > 0, inside: r.left >= fr.left && r.right <= fr.right + 0.5,
    };
  });
  check(
    'footer links the GitHub repository in a new tab',
    gh !== null && gh.href === 'https://github.com/igorsaevets/page2ai-extension' && gh.target === '_blank'
      && gh.rel.split(/\s+/).includes('noopener') && gh.text === '★ GitHub' && gh.visible && gh.inside,
    JSON.stringify(gh),
  );
  // The longest bridge status label must still leave the link inside the footer, on one line.
  const fits = await popup.evaluate(() => {
    const s = document.querySelector('#bridge-status');
    const before = s.textContent;
    s.textContent = 'another browser is connected';
    const f = document.querySelector('.footer');
    const link = document.querySelector('#github-link');
    if (!link) {
      s.textContent = before;
      return null;
    }
    const a = link.getBoundingClientRect();
    const res = { overflow: f.scrollWidth - f.clientWidth, right: a.right - f.getBoundingClientRect().right, h: a.height };
    s.textContent = before;
    return res;
  });
  check('footer fits beside the longest bridge status',
    fits !== null && fits.overflow <= 0 && fits.right <= 0.5 && fits.h < 20, JSON.stringify(fits));

  const disabled = await popup.$eval('#extract', (n) => n.disabled);
  check('extract button enabled', !disabled);

  await popup.click('#extract');
  await popup.waitForFunction(
    () => !document.querySelector('#result')?.hidden,
    { timeout: 90000, polling: 300 },
  );
  const stats = await popup.$eval('#stats', (n) => n.textContent);
  const status = await popup.$eval('#status', (n) => `${n.dataset.tone}: ${n.textContent}`);
  const preview = await popup.$eval('#preview-text', (n) => n.value);
  const logCount = await popup.$eval('#log-count', (n) => Number(n.textContent));

  check('stats mention docs profile', /profile: docs/.test(stats ?? ''), stats ?? '');
  check('markdown preview has h1', preview.includes('# Getting Started'));
  check('markdown preview has fence', preview.includes('```'));
  check('progress log populated', logCount > 0, `${logCount} entries`);
  check(
    'final status is ok/warn (copied or copy-hint)',
    /^(ok|warn):/.test(status ?? ''),
    status ?? '',
  );

  // --- Second popup: cached-result recovery ---
  await popup.close();
  const popup2 = await openPopup(page, ext);
  await popup2.waitForFunction(
    () => !document.querySelector('#result')?.hidden,
    { timeout: 5000, polling: 200 },
  );
  const status2 = await popup2.$eval('#status', (n) => n.textContent);
  const preview2 = await popup2.$eval('#preview-text', (n) => n.value);
  check('reopened popup recovers cached result', preview2.includes('# Getting Started'));
  check(
    'cached status says previous extraction',
    (status2 ?? '').includes('previous extraction'),
    status2 ?? '',
  );
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
