// P2A-114 (1.7.17): the tab shows a bot wall, not the page that was asked for. Two kinds, both Cloudflare's: its
// challenge page («Just a moment...») and its block page («Sorry, you have been blocked»). Up to 1.7.16 the extractor
// rendered either one and returned it as the page, with status 'ok'.
//
// The document's own HTTP status is the gate. Both walls come with an error status (403 on both, measured T398/T399),
// while a page that loads Cloudflare's scripts with a 2xx status is the page itself: a sign-in form with its own
// Turnstile widget, or the challenge platform's detection script, which ordinary pages load too. The status is the
// navigation entry's `responseStatus` (Chrome 109+, Firefox 129+, not Safari: MDN browser-compat-data). Where the
// browser does not give it, nothing is flagged and the page is read as before.
//
// The markers do not depend on the browser's language. Cloudflare translates its challenge page in the browser (a
// Russian Chrome shows «Один момент…» and Russian text, measured T399), so the title and the text are not used; the
// options object `_cf_chl_opt` and the orchestrate script are the same in every language. The block page stays in
// English in a Russian Chrome (T399), so core's rule for it is used as is (src/node/bot-wall.ts in @page2ai/core):
// the Ray ID line with the block sentence or the block title, in the visible text.
//
// Each wall is told in one factual sentence, worded as core words it: what the site answered. It names no tool and
// asks the reader for nothing (BL-70).

import type { BotWall, BotWallKind } from '../types';

/** What the check reads from a page; readBotWallSignals takes it from a document. */
export interface BotWallSignals {
  /** The document's HTTP status; undefined when the browser does not give it. */
  status: number | undefined;
  title: string;
  /** The page's visible text. */
  text: string;
  /** The text of each script without a src. */
  inlineScripts: string[];
  /** The src of each script that has one, as written. */
  scriptSrcs: string[];
}

const CHALLENGE_OPTIONS = '_cf_chl_opt';
// The orchestrate path only: /cdn-cgi/challenge-platform/ alone is also Cloudflare's detection script, which
// ordinary pages load.
const CHALLENGE_SCRIPT = /\/cdn-cgi\/challenge-platform\/(?:[^/?#]+\/)*orchestrate\//i;
const BLOCK_SENTENCE = /Sorry, you have been blocked/i;
const BLOCK_TITLE = /^\s*Attention Required!\s*\|\s*Cloudflare\s*$/i;
const RAY_ID = /Cloudflare Ray ID/i;

const isErrorStatus = (status: number | undefined): status is number =>
  typeof status === 'number' && status >= 400 && status <= 599;

/** The bot wall the signals show, or null. */
export const detectBotWall = (s: BotWallSignals): BotWall | null => {
  const { status } = s;
  if (!isErrorStatus(status)) return null;
  if (s.inlineScripts.some((text) => text.includes(CHALLENGE_OPTIONS))) {
    return { kind: 'cloudflare-challenge', status, evidence: `${CHALLENGE_OPTIONS} in an inline script` };
  }
  if (s.scriptSrcs.some((src) => CHALLENGE_SCRIPT.test(src))) {
    return { kind: 'cloudflare-challenge', status, evidence: 'a /cdn-cgi/challenge-platform/ orchestrate script' };
  }
  if (RAY_ID.test(s.text)) {
    if (BLOCK_SENTENCE.test(s.text)) {
      return { kind: 'cloudflare-block', status, evidence: '«Sorry, you have been blocked» (Cloudflare Ray ID)' };
    }
    if (BLOCK_TITLE.test(s.title)) {
      return { kind: 'cloudflare-block', status, evidence: '«Attention Required! | Cloudflare» (Cloudflare Ray ID)' };
    }
  }
  return null;
};

/** The signals of `doc` with HTTP status `status`. A page without an error status is not read at all. */
export const readBotWallSignals = (doc: Document, status: number | undefined): BotWallSignals => {
  const signals: BotWallSignals = { status, title: '', text: '', inlineScripts: [], scriptSrcs: [] };
  if (!isErrorStatus(status)) return signals;
  for (const script of Array.from(doc.querySelectorAll('script'))) {
    const src = script.getAttribute('src');
    if (src) signals.scriptSrcs.push(src);
    else signals.inlineScripts.push(script.textContent ?? '');
  }
  signals.title = doc.title ?? '';
  const body = doc.body;
  // innerText is the visible text; a DOM without layout (the unit test's) has textContent only.
  signals.text = body ? (typeof body.innerText === 'string' ? body.innerText : (body.textContent ?? '')) : '';
  return signals;
};

/** The HTTP status the browser got for this document; undefined where it does not say (0 or no entry). */
export const documentStatus = (): number | undefined => {
  try {
    const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    const status = nav?.responseStatus;
    return typeof status === 'number' && status > 0 ? status : undefined;
  } catch {
    return undefined;
  }
};

/** The bot wall this document is, or null. */
export const findBotWall = (doc: Document = document): BotWall | null =>
  detectBotWall(readBotWallSignals(doc, documentStatus()));

const SENTENCES: Record<BotWallKind, (w: BotWall) => string> = {
  'cloudflare-challenge': (w) => `the site's Cloudflare answered with a challenge page (${w.evidence}) instead of the page`,
  'cloudflare-block': (w) => `the site's Cloudflare answered with its block page, ${w.evidence}, instead of the page`,
};

/**
 * The refusal text, worded as core's describeBotWall: `HTTP 403: the site's Cloudflare answered with a challenge page
 * (_cf_chl_opt in an inline script) instead of the page; the page itself was not received`. A page script gets no
 * status text, so the status line is the number alone.
 */
export const describeBotWall = (wall: BotWall): string =>
  `HTTP ${wall.status}: ${SENTENCES[wall.kind](wall)}; the page itself was not received`;
