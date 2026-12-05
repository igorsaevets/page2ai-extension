// Page2AI e2e suite for tables built without <table> (P2A-123): the agent script (the extension's extractor, bundled
// by scripts/build-agent.mjs) on fixture pages, each read twice: as shipped, and with rebuildLayoutTables off (the
// control arm, the 1.7.6 behaviour).
//
//  /css-grid  — a CSS grid whose items are the cells, the shape of spinorama.org scores.html: a header of bold cells
//               (two span two columns), review links stacked with <br>, a pipe in a name, literal «***» values.
//  /flex-rows — a grid whose items each hold one flex row of cells, the shape of spinorama.org headphone_scores.html:
//               a bold header with sort icons, a rank number in the first column, a linked name.
//  /aria      — role="table" with row groups, column headers and a linked cell.
//  /cards, /link-grid, /features, /form-rows, /kv, /rich-grid, /loose-text, /ragged, /prose — layouts that are not
//               tables: a grid of cards with headings and pictures, a grid of links without a header, icon + text
//               rows, label + field rows, key + value rows without a header, a grid under a bold header whose cells
//               hold lists, rows with text between their boxes, rows whose boxes do not line up, paragraphs with links
//               side by side. Each renders exactly as with the option off.
//
// Run:  npm i --no-save puppeteer-core
//       npm run build:agent
//       node .e2e/e2e-div-tables.mjs

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

// AGENT_FN=<path> runs the suite on another build (the negative control: 1.7.6 must fail it).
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
<style>body{width:1200px} .grid{display:grid;grid-template-columns:repeat(11,minmax(0,1fr));gap:12px}
.s2{grid-column:span 2} .s11{grid-column:span 11} .columns{display:flex} .column{flex:none;padding:4px}
.w1{width:60px} .w2{width:120px} .w4{width:240px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px} .pic{display:block;width:200px;height:120px}
.links{display:grid;grid-template-columns:repeat(4,1fr);gap:8px} .row{display:flex;gap:12px;align-items:center}
.icon{width:24px;height:24px}</style></head>
<body><main><h1>${title}</h1>
<p>Fixture prose so that the extractor keeps the main region of this page as the content.</p>
${body}
<p>Closing paragraph of the fixture page, also prose, so the main region is long enough.</p></main></body></html>`;

const hpRow = (n, href, a, b, shape, score, price) =>
  `<div class="s11"><div class="columns"><div class="column w1"><span>${n}</span></div><div class="column w4"><a href="${href}"><b>${a}</b> ${b}</a></div><div class="column w2"><span>${shape}</span></div><div class="column w1"><span>${score}</span></div><div class="column w2"><span>${price}</span></div></div></div>`;
const sortIcon = '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0h10L5 10z"/></svg>';
const card = (n) =>
  `<div><img class="pic" alt="Picture ${n}" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='120'/%3E"><h3>Card ${n}</h3><p>Card ${n} text that describes a product in a sentence.</p></div>`;

const ROUTES = {
  '/css-grid': page('Speaker scores', `<div class="grid">
<div class="s2"><b>Brand Model</b></div><div><b>USD</b></div><div class="s2"><b>Reviews</b></div><div><b>-3dB</b></div><div><b>Flat.</b></div><div><b>Tone</b></div><div><b>w/sub</b></div><div><b>w/eq</b></div><div><b>w/both</b></div>
<div class="s2">Acme Monitor One</div><div>450</div><div class="s2"><a href="https://example.com/r/acme-one/asr">ASR</a>&nbsp;<br><a href="https://example.com/r/acme-one/eac">EAC</a></div><div>41.2Hz<br>43Hz</div><div>2.4dB<br>2.6dB</div><div><b>2.5</b><br>2.1</div><div>4.3<br>4.0</div><div>4.8<br>4.4</div><div>6.6<br>6.1</div>
<div class="s2">Beta Tower | Two</div><div>?</div><div class="s2"><a href="https://example.com/r/beta-two/asr">ASR</a></div><div>35Hz</div><div>1.9dB</div><div>5.1</div><div>7.2</div><div>6.0</div><div>8.3</div>
<div class="s2">Gamma Bookshelf</div><div>1200</div><div class="s2"><a href="https://example.com/r/gamma/vendor">Vendor</a></div><div>60Hz</div><div>3.0dB</div><div>***</div><div>***</div><div>5.0</div><div>7.1</div>
</div>`),
  '/flex-rows': page('Headphone ranking', `<div class="grid">
<div class="s11"><div class="columns"><div class="column w1"><b>#</b></div><div class="column w4"><span><b>Name</b>${sortIcon}</span></div><div class="column w2"><b>Shape</b></div><div class="column w1"><span><b>Score</b>${sortIcon}</span></div><div class="column w2"><b>Price</b></div></div></div>
${hpRow(1, 'https://example.com/hp/alpha', 'Alpha', 'One', 'over-ear', '72.1', '899.00 USD')}
${hpRow(2, 'https://example.com/hp/beta', 'Beta', 'Two', 'in-ear', '89.3', '199.00 USD')}
${hpRow(3, 'https://example.com/hp/gamma', 'Gamma', 'Three', 'on-ear', '45.3', '400.00 USD')}
</div>`),
  '/aria': page('Plans', `<div role="table" aria-label="Plans">
<div role="rowgroup"><div role="row"><span role="columnheader">Plan</span> <span role="columnheader">Price</span> <span role="columnheader">Seats</span></div></div>
<div role="rowgroup"><div role="row"><span role="cell"><a href="https://example.com/plans/free">Free</a></span> <span role="cell">0</span> <span role="cell">1</span></div>
<div role="row"><span role="cell">Team</span> <span role="cell">12</span> <span role="cell">10</span></div></div>
</div>`),
  '/cards': page('Cards', `<div class="cards">${[1, 2, 3, 4, 5, 6].map(card).join('')}</div>`),
  '/link-grid': page('Categories', `<div class="links">${[...Array(12)].map((_, i) => `<a href="https://example.com/c/${i + 1}">Category ${i + 1}</a>`).join('')}</div>`),
  '/features': page('Features', `<div>${['Fast', 'Private', 'Free'].map((f) => `<div class="row"><svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg><div><h3>${f}</h3><p>${f} is one of the reasons people pick this tool.</p></div></div>`).join('')}</div>`),
  '/form-rows': page('Form', `<form action="https://example.com/send"><div>${['Name', 'Email', 'Phone'].map((l) => `<div class="row"><label><b>${l}</b></label><input name="${l.toLowerCase()}"></div>`).join('')}</div></form>`),
  '/kv': page('Specs', `<div>${[['Weight', '2 kg'], ['Height', '30 cm'], ['Width', '20 cm'], ['Colour', 'Black']].map(([k, v]) => `<div class="row"><span class="w2">${k}</span><span>${v}</span></div>`).join('')}</div>`),
  '/rich-grid': page('Plans compared', `<div class="links">
<div><b>Basic</b></div><div><b>Pro</b></div><div><b>Team</b></div><div><b>Enterprise</b></div>
${['One', 'Two'].map((r) => [1, 2, 3, 4].map((c) => `<div><ul><li>Feature ${r} ${c} a</li><li>Feature ${r} ${c} b</li></ul></div>`).join('')).join('\n')}
</div>`),
  '/loose-text': page('Loose text', `<div>
<div class="row" style="justify-content:space-between"><b class="w2">Model</b> <b class="w1">Score</b></div>
${[['Alpha', 'raw words here', '9.5'], ['Beta', 'more raw words', '8.1'], ['Gamma', 'other raw words', '7.7']].map(([a, t, s]) => `<div class="row" style="justify-content:space-between"><span class="w2">${a}</span> ${t} <span class="w1">${s}</span></div>`).join('\n')}
</div>`),
  '/ragged': page('Ragged rows', `<div>
<div class="row"><b class="w2">Name</b><b class="w1">Score</b><b class="w1">Rank</b></div>
<div class="row"><span class="w2">Alpha</span><span class="w1">9.5</span><span class="w1">1</span></div>
<div class="row"><span class="w2">Beta</span><span class="w1">8.1</span><span class="w1">2</span></div>
<div class="row"><span class="w4">Gamma with a long name</span><span class="w1">7.7</span><span class="w1">3</span></div>
</div>`),
  '/prose': page('Prose', `<div><p>Read <a href="https://example.com/1">one</a> and <a href="https://example.com/2">two</a> first.</p><p>See <a href="https://example.com/3">three</a> or <a href="https://example.com/4">four</a> next.</p><p>Then <a href="https://example.com/5">five</a> and <a href="https://example.com/6">six</a> last.</p></div>`),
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
  args: ['--no-first-run', '--no-sandbox', '--disable-dev-shm-usage', '--lang=en-US', '--window-size=1366,900'],
  defaultViewport: { width: 1366, height: 900 },
});

// Both arms on one loaded page: as shipped, then with the option off.
const extract = async (route) => {
  const tab = await browser.newPage();
  await tab.goto(base + route, { waitUntil: 'load' });
  const on = await tab.evaluate(`(${AGENT_FN})({})`);
  const off = await tab.evaluate(`(${AGENT_FN})({ overrides: { rebuildLayoutTables: false } })`);
  await tab.close();
  const body = (r) => {
    const md = String(r?.markdown || '');
    const start = md.indexOf('# ');
    const end = md.indexOf('<!-- AI: MAIN CONTENT END -->');
    return md.slice(start < 0 ? 0 : start, end < 0 ? md.length : end);
  };
  return { on: body(on), off: body(off) };
};

try {
  const g = await extract('/css-grid');
  check('/css-grid: one table of 3 rows x 9 columns', g.on.includes('<!-- AI: TABLE FROM LAYOUT: css-grid, 3 rows x 9 columns -->'));
  check('/css-grid: the bold first row is the header, without its bold', g.on.includes('| Brand Model | USD | Reviews | -3dB | Flat. | Tone | w/sub | w/eq | w/both |'));
  check(
    '/css-grid: stacked values and links stay in their cells, joined by <br>',
    g.on.includes('| Acme Monitor One | 450 | [ASR](https://example.com/r/acme-one/asr)<br>[EAC](https://example.com/r/acme-one/eac) | 41.2Hz<br>43Hz | 2.4dB<br>2.6dB | **2.5**<br>2.1 | 4.3<br>4.0 | 4.8<br>4.4 | 6.6<br>6.1 |'),
    g.on.split('\n').find((l) => l.startsWith('| Acme')) || 'no row',
  );
  check('/css-grid: a pipe in a cell is escaped', g.on.includes('| Beta Tower \\| Two | ? | [ASR](https://example.com/r/beta-two/asr) |'));
  check('/css-grid: literal *** values stay', g.on.includes('| 60Hz | 3.0dB | *** | *** | 5.0 | 7.1 |'));
  check('/css-grid: the control arm has no table', !g.off.includes('| Brand Model |') && !g.off.includes('TABLE FROM LAYOUT'));

  const f = await extract('/flex-rows');
  check('/flex-rows: one table of 3 rows x 5 columns', f.on.includes('<!-- AI: TABLE FROM LAYOUT: rows, 3 rows x 5 columns -->'));
  check('/flex-rows: header without the sort icons', f.on.includes('| # | Name | Shape | Score | Price |'));
  check('/flex-rows: a row keeps rank, link and values', f.on.includes('| 1 | [Alpha One](https://example.com/hp/alpha) | over-ear | 72.1 | 899.00 USD |'));
  check('/flex-rows: no step marker and no "# Name" heading', !f.on.includes('AI_STEP_MARKER') && !/^#+ #? ?Name Shape/m.test(f.on));
  check('/flex-rows: the control arm has no table', !f.off.includes('| # | Name |') && !f.off.includes('TABLE FROM LAYOUT'));

  const a = await extract('/aria');
  check('/aria: one table of 2 rows x 3 columns', a.on.includes('<!-- AI: TABLE FROM LAYOUT: aria, 2 rows x 3 columns -->'));
  check('/aria: column headers are the header, a linked cell keeps its link', a.on.includes('| Plan | Price | Seats |') && a.on.includes('| [Free](https://example.com/plans/free) | 0 | 1 |'));
  check('/aria: the control arm has no table', !a.off.includes('| Plan |'));

  for (const route of ['/cards', '/link-grid', '/features', '/form-rows', '/kv', '/rich-grid', '/loose-text', '/ragged', '/prose']) {
    const n = await extract(route);
    check(`${route}: not a table, the output is the control arm's`, !n.on.includes('TABLE FROM LAYOUT') && n.on === n.off, n.on === n.off ? '' : 'arms differ');
  }
} catch (e) {
  check('suite ran', false, String(e?.stack || e));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
