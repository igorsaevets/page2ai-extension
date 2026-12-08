// Page2AI PDF e2e (P2A-098, 1.7.12): a tab that shows a PDF in Chrome's viewer is read by /pdf-extractor.js into
// @page2ai/core's PDF Markdown (page markers, printed page labels, escaped lines, pdf_* frontmatter), from the popup
// and from the Agent Bridge's sequence; a PDF without text is refused with core's code; an HTML page still goes to
// /extractor.js. The PDFs are synthetic (the builder is core's tests/node/fixtures/pdf-fixture.ts, ported).
//
// Run:  npm i --no-save puppeteer-core
//       npx wxt build --mode e2e
//       node .e2e/e2e-pdf.mjs

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

const EXT_PATH = path.resolve('.output/chrome-mv3-e2e');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
].filter(Boolean);

// core's makePdf: Helvetica, WinAnsi text, one line per Tj; null = a page that only draws a rectangle.
const escapeString = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
const latin1 = (s) => Buffer.byteLength(s, 'latin1');
const makePdf = ({ pages, title, romanFirst }) => {
  const n = pages.length;
  const pageObj = (i) => 4 + i * 2;
  const infoObj = 4 + n * 2;
  const objs = [];
  const labels = romanFirst ? ` /PageLabels << /Nums [0 << /S /r >> ${romanFirst} << /S /D >>] >>` : '';
  objs.push(`<< /Type /Catalog /Pages 2 0 R${labels} >>`);
  objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${n} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  pages.forEach((lines, i) => {
    const content = lines && lines.length > 0
      ? ['BT', '/F1 12 Tf', '14 TL', '72 720 Td', ...lines.flatMap((l, j) => [...(j > 0 ? ['T*'] : []), `(${escapeString(l)}) Tj`]), 'ET'].join('\n')
      : '0.5 g 72 72 200 200 re f';
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`);
    objs.push(`<< /Length ${latin1(content)} >>\nstream\n${content}\nendstream`);
  });
  objs.push(`<< /Producer (page2ai e2e)${title === undefined ? '' : ` /Title (${escapeString(title)})`} >>`);
  let out = '%PDF-1.7\n%' + String.fromCharCode(0xe2, 0xe3, 0xcf, 0xd3) + '\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(latin1(out)); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = latin1(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
};

const REPORT = makePdf({
  title: 'Annual Report 2026',
  romanFirst: 2,
  pages: [['Preface line'], ['Contents'], ['# Not a heading', 'Body text one'], null, ['Last page text']],
});
const SCAN = makePdf({ pages: [null, null] });
const HTML = '<!doctype html><html lang="en"><head><title>Plain page</title></head><body><main><h1>Plain page</h1>' +
  '<p>An ordinary paragraph of text for the HTML extractor, long enough to be read as content.</p></main></body></html>';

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
  if (req.url === '/files/report' || req.url === '/files/scan.pdf') {
    res.setHeader('content-type', 'application/pdf');
    res.end(req.url === '/files/report' ? REPORT : SCAN);
    return;
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(HTML);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const launch = (headless) => puppeteer.launch({
  executablePath: chromePath,
  headless,
  pipe: process.platform === 'win32',
  enableExtensions: [EXT_PATH],
  args: ['--no-first-run', '--disable-features=ChromeWhatsNewUI', '--no-sandbox', '--disable-dev-shm-usage'],
});

let browser;
try {
  browser = await launch(true);
} catch (e) {
  console.warn(`headless launch failed (${e.message}); retrying headful`);
  browser = await launch(false);
}

// The popup on a tab: click Extract, wait for a result or an error, read status, stats and preview.
const popupRun = async (url) => {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 15000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  await page.bringToFront();
  const ext = [...(await browser.extensions()).values()][0];
  await page.triggerExtensionAction(ext);
  const target = await browser.waitForTarget((t) => t.type() === 'page' && t.url().includes('popup.html'), { timeout: 10000 });
  const popup = (await target.page()) ?? (await target.asPage());
  await popup.waitForSelector('#extract', { timeout: 5000 });
  await popup.click('#extract');
  await popup.waitForFunction(() => {
    const s = document.querySelector('#status');
    return (s && /^(Done|Not read)/.test(s.textContent ?? '')) || s?.dataset.tone === 'error';
  }, { timeout: 30000 }).catch(() => {});
  const out = await popup.evaluate(() => ({
    status: document.querySelector('#status')?.textContent ?? '',
    tone: document.querySelector('#status')?.dataset.tone ?? '',
    stats: document.querySelector('#stats')?.textContent ?? '',
    resultHidden: document.querySelector('#result')?.hidden ?? true,
    preview: document.querySelector('#preview-text')?.value ?? '',
  }));
  await popup.close().catch(() => {});
  await page.close().catch(() => {});
  return out;
};

try {
  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes('background'), { timeout: 15000 });
  const sw = await swTarget.worker();

  // 1. Popup on a PDF at an address without .pdf.
  const r = await popupRun(`${base}/files/report`);
  check('popup: a PDF tab is read and copied', r.status.startsWith('Done') && r.tone === 'ok', r.status);
  check('popup: the stats name the pages', r.stats.startsWith('PDF: pages 1-5 of 5'), r.stats);
  const md = r.preview;
  for (const [name, needle] of [
    ['frontmatter: extractor_source pdf', 'extractor_source: "pdf"'],
    ['frontmatter: pdf_pages', 'pdf_pages: 5\n'],
    ['frontmatter: pdf_pages_read', 'pdf_pages_read: "1-5"'],
    ['frontmatter: a page without text counted', 'pdf_pages_without_text: 1\n'],
    ['frontmatter: the PDF title', 'title: "Annual Report 2026"'],
    ['frontmatter: the extension named', 'extractor: "page2ai-extension"'],
    ['marker: printed roman label', '<!-- page 1 (printed i) -->\nPreface line'],
    ['marker: printed number after the roman pages', '<!-- page 3 (printed 1) -->'],
    ['escape: a line that would be a heading', '\n\\# Not a heading\nBody text one\n'],
    ['no-text page line', '<!-- page 4 (printed 2) -->\n[no text on this page: it may be a scan or a picture]'],
    ['last page', '<!-- page 5 (printed 3) -->\nLast page text\n'],
  ]) check(name, md.includes(needle), needle.replace(/\n/g, '\\n'));
  check('no HTML-extractor wrapper in a PDF result', !md.includes('AI: PAGE CONTENT START') && !md.includes('# Untitled page'));

  // 2. Popup on a PDF without a text layer: refused, nothing copied.
  const s = await popupRun(`${base}/files/scan.pdf`);
  check('popup: a scan is refused with the reason', s.status.startsWith('Not read: the PDF has 2 pages and none of them holds text') && s.tone === 'error', s.status);
  check('popup: no result shown for a refusal', s.resultHidden === true);

  // 3. The Agent Bridge's sequence (background tab, staged options, pinned injection) on both PDFs.
  const bridge = await sw.evaluate(async (urls) => {
    const out = [];
    for (const url of urls) {
      const tab = await chrome.tabs.create({ url, active: false });
      await new Promise((resolve) => {
        const done = () => { chrome.tabs.onUpdated.removeListener(on); resolve(); };
        const on = (id, info) => { if (id === tab.id && info.status === 'complete') done(); };
        chrome.tabs.onUpdated.addListener(on);
        setTimeout(done, 15000);
      });
      let result = null;
      let resolveIt;
      const got = new Promise((r) => { resolveIt = r; });
      const listener = (msg, sender) => {
        if (sender.tab?.id === tab.id && msg.type === 'PAGE2AI_RESULT' && msg.bridgeRun === 'e2e') { result = msg.result; resolveIt(); }
      };
      chrome.runtime.onMessage.addListener(listener);
      const [staged] = await chrome.scripting.executeScript({ target: { tabId: tab.id },
        func: (key, opts) => { globalThis[key] = opts; return { href: location.href, type: document.contentType }; },
        args: ['__page2aiOptions', { profile: 'auto', overrides: { includeImages: true, includeFrontmatter: false }, bridgeRun: 'e2e' }] });
      await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [staged.documentId] }, files: ['/pdf-extractor.js'] });
      await Promise.race([got, new Promise((r) => setTimeout(r, 30000))]);
      chrome.runtime.onMessage.removeListener(listener);
      await chrome.tabs.remove(tab.id).catch(() => {});
      out.push({ type: staged.result.type, status: result?.status, error: result?.error, md: result?.markdown ?? '' });
    }
    return out;
  }, [`${base}/files/report`, `${base}/files/scan.pdf`]);
  check('bridge: the document type is application/pdf', bridge[0].type === 'application/pdf', bridge[0].type);
  check('bridge: a PDF is read without frontmatter when asked', bridge[0].status === 'ok' && bridge[0].md.startsWith('<!-- page 1 (printed i) -->'), bridge[0].md.slice(0, 40));
  check('bridge: a scan is refused with core\'s code', bridge[1].status === 'refused' && bridge[1].error?.name === 'pdf-no-text', JSON.stringify(bridge[1].error));

  // 4. An HTML page still goes to the HTML extractor.
  const h = await popupRun(`${base}/plain`);
  check('popup: an HTML page is read by the HTML extractor', h.status.startsWith('Done') && h.stats.startsWith('profile:') && h.preview.includes('An ordinary paragraph'), h.stats);
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed === 0 ? 0 : 1);
