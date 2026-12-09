// Page2AI e2e suite for definition lists (P2A-133, P2A-134): the agent script (the extension's extractor, bundled by
// scripts/build-agent.mjs) on fixture pages.
//
//  /blocks — a <dd> holding a code block, a second paragraph, a list, a table or a nested definition list, as Sphinx
//            writes an API entry: each block keeps its shape at the list's column (until 1.7.14 the definition was one
//            `: ` line and docs.python.org's 43 code examples came out as prose); the first paragraph keeps its `: ` mark.
//  /code   — the code renderer's element: a <pre> whose first <code> is one name inside a link (a Sphinx grammar block)
//            or that wraps each line in its own <code> prints the whole <pre>; a copy button beside the <code> stays out.
//  /groups — P2A-134: terms and definitions wrapped in <div> groups (Tailwind's description lists) and a note standing
//            in the list are printed; 1.7.14 dropped them.
//  /plain  — definitions that hold only text, one paragraph, a <br> or a row of <div>s: the lines these always had,
//            line for line (the control).
//
// Run:  npm i --no-save puppeteer-core
//       npm run build:agent
//       node .e2e/e2e-definition-lists.mjs

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

// AGENT_FN=<path> runs the suite on another build (the negative control: 1.7.14 must fail /blocks, /code, /groups).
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
<style>.row{display:flex;gap:8px}</style></head>
<body><main><h1>${title}</h1>
<p>Fixture prose so that the extractor keeps the main region of this page as the content.</p>
${body}
<p>Closing paragraph of the fixture page, also prose, so the main region is long enough.</p></main></body></html>`;

const ROUTES = {
  '/blocks': page('Definition blocks', `<dl class="py function"><dt class="sig sig-object py" id="abs"><span class="sig-name descname">abs</span>(<em class="sig-param">x</em>)</dt><dd><p>Return the absolute value of a number.</p><div class="highlight-python3 notranslate"><div class="highlight"><pre><span class="gp">&gt;&gt;&gt; </span>abs(-3)
3</pre></div></div><p>If x defines a dunder method, it is called.</p><dl class="field-list simple"><dt class="field-odd">Parameters</dt><dd class="field-odd"><ul class="simple"><li><p>x - the value</p></li><li><p>y - the other</p></li></ul></dd><dt class="field-even">Returns</dt><dd class="field-even"><p>The sum.</p></dd></dl></dd></dl>
<dl class="glossary"><dt id="term-bdfl">BDFL</dt><dd><p>Benevolent Dictator For Life.</p><p>A title once held by the language's creator.</p></dd><dt>Limits</dt><dd><p>Per plan:</p><table><tr><th>Plan</th><th>Calls</th></tr><tr><td>Free</td><td>100</td></tr></table></dd><dt>Plain</dt><dd>A short definition.</dd></dl>`),
  '/code': page('Code elements', `<dl><dt>Grammar</dt><dd><p>The rule:</p><pre class="highlight"><strong id="g-cv">complexvalue</strong>: <a href="#g-fv"><code class="xref">floatvalue</code></a> |
              <a href="#g-fv"><code class="xref">floatvalue</code></a> ("j" | "J")</pre></dd></dl>
<pre><code>first line of the listing</code>
<code>second line of the listing</code></pre>
<pre><button>Copy</button><code>npm run build:agent</code></pre>`),
  '/groups': page('Definition groups', `<dl class="divide-y"><div class="row"><dt>Full name</dt><dd>Margot Foster</dd></div><div class="row"><dt>Role</dt><dd>Backend developer</dd></div></dl>
<dl><p>Note: the values below are estimates.</p><dt>Speed</dt><dd>Fast</dd></dl>`),
  '/plain': page('Plain definitions', `<dl><dt>Price</dt><dd>Five dollars <a href="https://example.com/pricing">per month</a></dd><dt>Size</dt><dd><p>Twelve megabytes.</p></dd><dt>Lines</dt><dd>One<br>Two</dd><dt>Row</dt><dd><div>Left cell</div><div>Right cell</div></dd><dt>Hidden code</dt><dd>Shown text.<pre style="display:none">hidden listing</pre></dd></dl>`),
};

const fences = (md) =>
  [...md.matchAll(/^( *)```[^\n]*\n([\s\S]*?)\n\1```/gm)].map((m) =>
    m[2].split('\n').map((l) => l.slice(m[1].length)).join('\n'));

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

const extract = async (route) => {
  const tab = await browser.newPage();
  await tab.goto(base + route, { waitUntil: 'load' });
  const r = await tab.evaluate(`(${AGENT_FN})({})`);
  await tab.close();
  const md = String(r?.markdown || '');
  // The page body only: from the fixture's first prose line to its closing line.
  const start = md.indexOf('Fixture prose');
  const end = md.indexOf('Closing paragraph');
  return md.slice(start < 0 ? 0 : start, end < 0 ? md.length : end);
};

try {
  const b = await extract('/blocks');
  const bf = fences(b);
  check('blocks: the example in a <dd> is one fence, line for line', bf.includes('>>> abs(-3)\n3'), JSON.stringify(bf));
  check('blocks: the first paragraph keeps its `: ` line under the term',
    /^\*\*abs\b[^\n]*\*\*\n: Return the absolute value of a number\.$/m.test(b), JSON.stringify(b.slice(0, 300)));
  check('blocks: the paragraph after the code is its own paragraph',
    /\n```\n\nIf x defines a dunder method, it is called\.\n/.test(b));
  check('blocks: a list in a nested definition is a list at the column',
    /^\*\*Parameters\*\*\n\n- x - the value\n- y - the other$/m.test(b));
  check('blocks: a second paragraph is set off by a blank line',
    /^: Benevolent Dictator For Life\.\n\nA title once held by the language's creator\.$/m.test(b));
  check('blocks: a table in a definition is a table', /^\| Plan \| Calls \|\n\| --- \| --- \|\n\| Free \| 100 \|$/m.test(b));
  check('blocks: a term after a walked definition starts its own paragraph, its text definition keeps its line',
    /\n\n\*\*Plain\*\*\n: A short definition\.\n/.test(b));
  check('blocks: no fence or list is indented four spaces into code', !/^ {4,}(```|- )/m.test(b));

  const c = await extract('/code');
  const cf = fences(c);
  check('code: a grammar <pre> prints its whole text, not its first <code>',
    cf.includes('complexvalue: floatvalue |\n              floatvalue ("j" | "J")'), JSON.stringify(cf));
  check('code: a <pre> with a <code> per line prints every line',
    cf.includes('first line of the listing\nsecond line of the listing'), JSON.stringify(cf));
  check('code: a copy button beside the <code> stays out of the block', cf.includes('npm run build:agent'), JSON.stringify(cf));

  const g = await extract('/groups');
  check('groups: terms and definitions in <div> groups are printed',
    /^\*\*Full name\*\*\n: Margot Foster\n\*\*Role\*\*\n: Backend developer$/m.test(g), JSON.stringify(g.slice(0, 400)));
  check('groups: a note standing in the list is printed before its terms',
    /^Note: the values below are estimates\.\n\n\*\*Speed\*\*\n: Fast$/m.test(g));

  const p = await extract('/plain');
  const want = [
    '**Price**',
    ': Five dollars [per month](https://example.com/pricing)',
    '**Size**',
    ': Twelve megabytes.',
    '**Lines**',
    ': One Two',
    '**Row**',
    ': Left cell Right cell',
    '**Hidden code**',
    ': Shown text.',
  ].join('\n');
  check('plain: text-only definitions keep their lines (control)', p.includes(want), JSON.stringify(p.slice(0, 500)));
  check('plain: a hidden <pre> stays out', !p.includes('hidden listing'));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed (${path.basename(AGENT_FN_PATH)})`);
process.exit(failed ? 1 : 0);
