#!/usr/bin/env node
// Unit test for lib/core/bot-wall.ts (P2A-114, 1.7.17): which pages are a bot wall and not the page. Each case is a
// synthetic page and the HTTP status its document came with; the want is the wall's kind, or null for a page the
// extractor must read as before. linkedom (installed with wxt) parses the pages; it has no layout, so the visible text
// is textContent here. Node 24 strips the types, so the module is imported as it ships.
//
//   node scripts/bot-wall.test.mjs
//   BW_MODULE=<path to another bot-wall.ts> node scripts/bot-wall.test.mjs   (run it on another build)
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOD = process.env.BW_MODULE || join(ROOT, 'lib/core/bot-wall.ts');
let parseHTML;
try {
  ({ parseHTML } = createRequire(join(ROOT, 'package.json'))('linkedom'));
} catch {
  console.log('SETUP FAIL: linkedom (installed with wxt) is missing: run npm ci');
  process.exit(2);
}
const { detectBotWall, readBotWallSignals, describeBotWall } = await import(pathToFileURL(MOD).href);

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  -- ${detail}` : ''}`);
};

const page = (title, body, lang = 'en') =>
  `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

// A challenge page in the shape Cloudflare serves: an options object in an inline script, and the orchestrate
// script that object loads. Hosts and ids are made up.
const CHL_OPT = `<script>(function(){window._cf_chl_opt = {cvId: '3', cZone: 'wall-test.example', cType: 'managed', cRay: '0000000000000000'};
var a = document.createElement('script'); a.src = '/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=0000000000000000';
document.getElementsByTagName('head')[0].appendChild(a);}());</script>`;
const CHL_BODY = `<div class="main-wrapper"><h1>wall-test.example</h1><p>Checking the connection before the page opens.</p>
<div id="challenge-stage"></div><noscript><div id="challenge-error-title">Turn on JavaScript and cookies to go on</div></noscript>
<div class="ray-id">Ray ID: <code>0000000000000000</code></div></div>`;
const challengeEn = page('Just a moment...', CHL_BODY + CHL_OPT);
// The same page as a browser in another language shows it: Cloudflare translates title and text in the page.
const challengeRu = page('Проверка браузера…', '<h1>wall-test.example</h1><p>Сайт проверяет соединение, подождите.</p>' + CHL_OPT, 'ru');
// The live DOM once the inline script has run: the orchestrate script is an element (no options object left in a
// script of its own).
const challengeOrchestrate = page('Just a moment...', CHL_BODY +
  '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=0000000000000000"></script>');
const challengeAbsolute = page('Just a moment...', CHL_BODY +
  '<script src="https://wall-test.example/cdn-cgi/challenge-platform/h/g/orchestrate/managed/v1?ray=0000000000000000"></script>');

// The block page: the block sentence, the title, and the Ray ID line in its footer.
const BLOCK_FOOTER = '<div class="cf-error-footer"><p><span>Cloudflare Ray ID: <strong>0000000000000000</strong></span>' +
  '<span>Your IP: <span>192.0.2.1</span></span><span>Performance &amp; security by Cloudflare</span></p></div>';
const blockPage = page('Attention Required! | Cloudflare',
  '<div id="cf-wrapper"><div id="cf-error-details"><h1>Sorry, you have been blocked</h1>' +
  '<h2>You are unable to access wall-test.example</h2><p>This website is using a security service.</p></div>' + BLOCK_FOOTER + '</div>');
const blockTitleOnly = page('Attention Required! | Cloudflare',
  '<div id="cf-wrapper"><div id="cf-error-details"><h1>Access to this site was refused</h1></div>' + BLOCK_FOOTER + '</div>');

// Pages that are the page.
const ARTICLE = '<article><h1>Notes from one migration</h1><p>The team moved the site behind a CDN and wrote down what changed.</p></article>';
const turnstileForm = page('Sign in', ARTICLE + '<form><div class="cf-turnstile" data-sitekey="0x0000"></div></form>' +
  '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>');
const detectionScript = page('Forbidden', ARTICLE + '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>');
const siteNotFound = page('Page not found', '<h1>404</h1><p>No page here.</p><footer>Cloudflare Ray ID: 0000000000000000</footer>');
const quotesBlockSentence = page('Why visitors see a block page', ARTICLE +
  '<p>A reader wrote that the site said «Sorry, you have been blocked» and nothing else.</p>');
const helpArticle = page('Why was I blocked?', ARTICLE +
  '<p>The page reads «Sorry, you have been blocked» and shows a Cloudflare Ray ID at the bottom.</p>');
const markerInText = page('Forbidden', ARTICLE + '<pre><code>window._cf_chl_opt = {}</code></pre>' +
  '<p>/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1 is the path the challenge loads.</p>');
const originDown = page('wall-test.example | 521: Web server is down',
  '<div id="cf-wrapper"><div id="cf-error-details"><h1>Web server is down</h1></div>' + BLOCK_FOOTER + '</div>');

const CASES = [
  ['a challenge page, 403', challengeEn, 403, 'cloudflare-challenge'],
  ['the challenge page in another language, 403: no English text needed', challengeRu, 403, 'cloudflare-challenge'],
  ['a challenge page with its orchestrate script only, 403', challengeOrchestrate, 403, 'cloudflare-challenge'],
  ['a challenge page whose orchestrate script has an absolute URL, 403', challengeAbsolute, 403, 'cloudflare-challenge'],
  ['a challenge page, 429', challengeEn, 429, 'cloudflare-challenge'],
  ['a challenge page, 503', challengeEn, 503, 'cloudflare-challenge'],
  ['the block page, 403', blockPage, 403, 'cloudflare-block'],
  ['the block page by its title and Ray ID, 403', blockTitleOnly, 403, 'cloudflare-block'],
  // The status gate: a page with a 2xx status, or one whose status the browser does not give, is read as before.
  ['the challenge markup with a 200 status (the page after the challenge reuses nothing, but no flag on 2xx)', challengeEn, 200, null],
  ['the block markup with a 200 status', blockPage, 200, null],
  ['a challenge page whose status the browser does not give', challengeEn, undefined, null],
  ['a challenge page with status 0', challengeEn, 0, null],
  ['a 3xx status', challengeEn, 304, null],
  // Pages with a Cloudflare word in them that are not a wall.
  ['a sign-in form with its own Turnstile widget, 200', turnstileForm, 200, null],
  ['the same form served with 403', turnstileForm, 403, null],
  ['a 403 page that loads the challenge platform\'s detection script (not orchestrate)', detectionScript, 403, null],
  ['a site\'s own 404 page with a Ray ID line', siteNotFound, 404, null],
  ['a 403 page that quotes the block sentence, without a Ray ID', quotesBlockSentence, 403, null],
  ['a help article quoting the block sentence and the Ray ID, 200', helpArticle, 200, null],
  ['a 403 page that shows the markers as text, not as scripts', markerInText, 403, null],
  ['Cloudflare\'s «Web server is down» page, 521: an error page, not the block page', originDown, 521, null],
];

for (const [name, html, status, want] of CASES) {
  const { document } = parseHTML(html);
  const wall = detectBotWall(readBotWallSignals(document, status));
  const got = wall ? wall.kind : null;
  check(`${name}: ${want ?? 'not a wall'}`, got === want && (!wall || wall.status === status), JSON.stringify(wall));
}

// Nothing is read from a page without an error status: the check costs nothing on an ordinary page.
const { document: okDoc } = parseHTML(challengeEn);
const okSignals = readBotWallSignals(okDoc, 200);
check('a 200 page: no script, title or text is read',
  okSignals.inlineScripts.length === 0 && okSignals.scriptSrcs.length === 0 && okSignals.title === '' && okSignals.text === '',
  JSON.stringify(okSignals).slice(0, 200));

// The sentences, worded as core's describeBotWall, with the number alone as the status line.
const { document: chlDoc } = parseHTML(challengeEn);
const { document: blkDoc } = parseHTML(blockPage);
const chlText = describeBotWall(detectBotWall(readBotWallSignals(chlDoc, 403)));
const blkText = describeBotWall(detectBotWall(readBotWallSignals(blkDoc, 403)));
check('the challenge sentence', chlText ===
  "HTTP 403: the site's Cloudflare answered with a challenge page (_cf_chl_opt in an inline script) instead of the page; the page itself was not received",
  chlText);
check('the block sentence', blkText ===
  "HTTP 403: the site's Cloudflare answered with its block page, «Sorry, you have been blocked» (Cloudflare Ray ID), instead of the page; the page itself was not received",
  blkText);

console.log(failures ? `\nFAILED: ${failures} check(s)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
