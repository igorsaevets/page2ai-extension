#!/usr/bin/env node
// VERDICT OK when the page the Chrome Web Store links to as this extension's privacy policy serves this PRIVACY.md.
//
// Since BL-67 (2026-11-28) the store's «Privacy policy» link is https://page2ai.net/privacy/chrome-extension/, a page of
// the docs site (igorsaevets/page2ai-docs) generated from PRIVACY.md by its scripts/sync-extension-privacy.mjs, which
// writes the SHA-256 of the PRIVACY.md it used into <meta name="page2ai-policy-sha256">. The github.com page of
// PRIVACY.md, the link before, answered the store's reachability check 429/503 now and then, and the store refused
// the 1.7.4 and 1.7.5 submissions with «Privacy policy link is not reachable».
//
// publish-chrome.yml runs this before anything is uploaded: a release whose PRIVACY.md is not on that page yet, or a
// page that does not answer, stops here instead of at the store. Fix a FAIL in page2ai-docs:
//   node scripts/sync-extension-privacy.mjs, commit, push, wait for its deploy; then run the publish again.
//
//   node scripts/check-privacy-page.mjs [--file PRIVACY.md] [--url https://page2ai.net/privacy/chrome-extension/]
// The hash is taken over the file with a BOM removed and CRLF turned into LF, the way git stores it. Node 20+.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const file = opt('--file', 'PRIVACY.md');
const url = opt('--url', 'https://page2ai.net/privacy/chrome-extension/');
const META_NAME = 'page2ai-policy-sha256';

const fail = (msg) => {
  console.log(`VERDICT: FAIL - ${msg}`);
  process.exit(1);
};

const BOM = String.fromCharCode(0xfeff);
let text = await readFile(file, 'utf8');
if (text.startsWith(BOM)) text = text.slice(1);
const want = createHash('sha256').update(text.replace(/\r\n?/g, '\n'), 'utf8').digest('hex');

// A fresh query string on every attempt: GitHub Pages ignores it and its CDN keys on it, so no cached copy answers.
let status = 0;
let html = '';
let last = '';
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    const res = await fetch(`${url}?publish-check=${Date.now()}`, {
      headers: { 'User-Agent': 'page2ai-extension check-privacy-page' },
      redirect: 'manual',
    });
    status = res.status;
    if (status === 200) {
      html = await res.text();
      break;
    }
    last = `HTTP ${status}${res.headers.get('location') ? ` to ${res.headers.get('location')}` : ''}`;
    // Only an overloaded or failing server is worth asking again; a redirect or a 404 answers the same next time.
    if (status !== 429 && status < 500) break;
  } catch (e) {
    last = String(e?.cause?.code || e?.message || e);
  }
  if (attempt < 4) await new Promise((r) => setTimeout(r, 2000 + Math.random() * 6000));
}
// A redirect is a failure too: the URL saved in the store must answer 200 itself.
if (status !== 200) fail(`${url} did not answer 200 (${last}); the store would refuse the submission the same way`);

const meta = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).find((m) => new RegExp(`name=["']?${META_NAME}["'\\s>]`).test(m));
const got = meta?.match(/content=["']?([0-9a-f]{64})/)?.[1];
if (!got) fail(`${url} has no ${META_NAME} meta: is it still the page generated from PRIVACY.md?`);
if (got !== want) {
  fail(
    `${url} serves the policy of a different PRIVACY.md (page ${got.slice(0, 12)}, this ${file} ${want.slice(0, 12)}). ` +
      'In page2ai-docs: node scripts/sync-extension-privacy.mjs, commit, push, wait for the deploy.',
  );
}
console.log(`VERDICT: OK - ${url} serves this ${file} (sha256 ${want})`);
