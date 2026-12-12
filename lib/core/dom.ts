// DOM helpers shared by the renderer and the tab/dropdown machinery.
// Ported from Rev-032v2 prototype (Sections 12-13, 15, 20-21, 24 + image/math/pseudo helpers).

import { absUrl, cleanBlock, cleanInline, sleep } from './utils';
import type { ResolvedConfig, SrcResolution } from '../types';

// --- Computed style cache (Section 6) ---

let computedStyleCache = new WeakMap<Element, CSSStyleDeclaration>();

export const getCachedComputedStyle = (el: Element): CSSStyleDeclaration => {
  let c = computedStyleCache.get(el);
  if (!c) {
    c = window.getComputedStyle(el);
    computedStyleCache.set(el, c);
  }
  return c;
};

export const resetComputedStyleCache = (): void => {
  computedStyleCache = new WeakMap<Element, CSSStyleDeclaration>();
};

// --- Visibility (Section 12) ---

export const isVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  return !element.hidden;
};

// Content visibility — does NOT skip opacity:0 (scroll-triggered animations).
// Elements with opacity:0 often contain critical page sections that animate in
// on scroll (Framer Motion, GSAP, AOS, Intersection Observer).
export const isContentVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden') return false;
  // `hidden="until-found"` is a collapsed section that the browser's find-in-page opens (an accordion panel):
  // Chrome renders it with content-visibility: hidden, not display: none, and the page means it as content.
  // @page2ai/core keeps it as well (P2A-025: a review page's collapsed check results were dropped).
  return !element.hidden || isUntilFound(element);
};

export const isUntilFound = (el: Element): boolean =>
  (el.getAttribute('hidden') || '').trim().toLowerCase() === 'until-found';

export const isClickablyVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  if (element.hidden) return false;
  const r = element.getBoundingClientRect();
  return (
    r.width > 0 && r.height > 0 &&
    r.right >= 0 && r.left <= window.innerWidth &&
    r.bottom >= 0 && r.top <= window.innerHeight
  );
};

// Page-wide visibility check for tab discovery: unlike isClickablyVisible,
// does NOT require the element to be inside the current viewport.
export const isDiscoverablyVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  if (element.hidden) return false;
  const r = element.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

export const ensureElementInViewport = async (el: Element | null | undefined): Promise<void> => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
  try {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  } catch {
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch {
      // ignore
    }
  }
  await sleep(80);
  resetComputedStyleCache();
};

// Finds the nearest heading above an element (for tab group context).
export const getNearestHeadingText = (el: Element): string => {
  let node: Element | null = el;
  let depth = 0;
  while (node && node !== document.body && depth < 20) {
    let sib: Element | null = node.previousElementSibling;
    let sibDepth = 0;
    while (sib && sibDepth < 5) {
      if (sib.matches && sib.matches('h1,h2,h3,h4,h5,h6')) {
        return (sib.textContent || '').trim().substring(0, 60);
      }
      const innerH = sib.querySelector && sib.querySelector('h1,h2,h3,h4,h5,h6');
      if (innerH) return (innerH.textContent || '').trim().substring(0, 60);
      sib = sib.previousElementSibling;
      sibDepth++;
    }
    node = node.parentElement;
    depth++;
  }
  return '';
};

// --- Image source resolution (Section 13) ---

export const parseSrcset = (s: string | null | undefined): Array<{ url: string; weight: number }> => {
  if (!s || !s.includes(',') || !/\s\d+(\.\d+)?[wx]\b/.test(s)) return [];
  return s
    .split(',')
    .map((p) => p.trim().split(/\s+/))
    .map(([u, d]) => ({ url: u ?? '', weight: d ? parseFloat(d) : 0 }))
    .filter((c) => c.url);
};

export const resolveLazyImageSrc = (img: Element | null | undefined): SrcResolution => {
  if (!img || img.nodeType !== Node.ELEMENT_NODE) return { src: '', candidates: [] };
  const image = img as HTMLImageElement;
  const all = [
    image.currentSrc,
    img.getAttribute('src'),
    img.getAttribute('data-src'),
    img.getAttribute('data-original'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('data-lazy'),
    img.getAttribute('data-defer-src'),
    img.getAttribute('data-srcset'),
    img.getAttribute('srcset'),
  ].filter(Boolean) as string[];
  let candidates: string[] = [];
  for (const c of all) {
    const p = parseSrcset(c);
    if (p.length) {
      candidates = candidates.concat(p.map((x) => absUrl(x.url)));
      const sorted = [...p].sort((a, b) => b.weight - a.weight);
      if (sorted[0]) return { src: absUrl(sorted[0].url), candidates };
      continue;
    }
    if (/^data:image\/[^,]+,[^a-zA-Z0-9]*$/.test(c)) continue;
    if (/^data:image\/svg\+xml/.test(c) && c.length < 200) continue;
    return { src: absUrl(c), candidates };
  }
  return { src: '', candidates };
};

export const resolvePictureSrc = (pic: Element): SrcResolution => {
  let candidates: string[] = [];
  for (const s of pic.querySelectorAll('source')) {
    const ss = s.getAttribute('srcset') || s.getAttribute('data-srcset');
    const p = parseSrcset(ss);
    if (p.length) candidates = candidates.concat(p.map((x) => absUrl(x.url)));
  }
  const fi = pic.querySelector('img');
  if (fi) {
    const f = resolveLazyImageSrc(fi);
    candidates = candidates.concat(f.candidates);
    if (f.src) return { src: f.src, candidates };
  }
  if (candidates.length) return { src: candidates[0]!, candidates };
  return { src: '', candidates };
};

export const isDecorativeImageSrc = (
  src: string | null | undefined,
  config: Pick<ResolvedConfig, 'filterDecorativeImages' | 'decorativeImageFilenamePatterns'>,
): boolean => {
  if (!config.filterDecorativeImages || !src) return false;
  try {
    const path = new URL(src, location.href).pathname;
    return config.decorativeImageFilenamePatterns.some((p) => p.test(path));
  } catch {
    return false;
  }
};

export const isDecorativeAlt = (
  alt: string | null | undefined,
  config: Pick<ResolvedConfig, 'filterDecorativeAlt' | 'decorativeAltPattern' | 'decorativeAltMaxWords'>,
): boolean => {
  if (!config.filterDecorativeAlt || !alt) return false;
  if (!config.decorativeAltPattern.test(alt)) return false;
  const words = alt.trim().split(/\s+/);
  return words.length <= config.decorativeAltMaxWords;
};

export const shouldSkipImage = (
  src: string,
  alt: string,
  config: Pick<
    ResolvedConfig,
    | 'filterDecorativeImages'
    | 'decorativeImageFilenamePatterns'
    | 'filterDecorativeAlt'
    | 'decorativeAltPattern'
    | 'decorativeAltMaxWords'
    | 'includeImages'
  >,
): boolean => {
  // Every image branch of the renderer asks here, so includeImages: false drops them all.
  if (config.includeImages === false) return true;
  if (isDecorativeImageSrc(src, config)) return true;
  if (isDecorativeAlt(alt, config)) return true;
  return false;
};

// --- Shadow DOM walker (Section 15) ---

export const queryAllDeep = (
  root: Node | null | undefined,
  sel: string,
  traverseShadowDom: boolean,
): Element[] => {
  const r: Element[] = [];
  if (!root) return r;
  const v = (n: Node | ShadowRoot | null): void => {
    if (!n) return;
    if (n.nodeType === Node.ELEMENT_NODE && typeof (n as Element).matches === 'function') {
      try {
        if ((n as Element).matches(sel)) r.push(n as Element);
      } catch {
        // ignore invalid selector matches
      }
    }
    const shadow = (n as Element).shadowRoot;
    if (shadow && traverseShadowDom) v(shadow);
    const children = (n as Element).children || n.childNodes || [];
    for (const c of children) {
      if (c.nodeType === Node.ELEMENT_NODE || c.nodeType === Node.DOCUMENT_FRAGMENT_NODE) v(c);
    }
  };
  v(root);
  return r;
};

// The children of a node as the browser renders them: the flat tree (CSS Scoping 1). A shadow host shows its
// shadow root's children, not its own; a <slot> shows the nodes assigned to it, or its own children (the
// fallback) when none are, and is display: contents, so those take its place. A host's light child that no slot
// takes is not rendered. Every walk of the renderers reads children through this, so content in an open shadow
// root comes out where the page shows it: inside a list item, a paragraph, a heading, a link or a button
// (P2A-088: the inline pass read light children only, and a block appended the shadow root after them, so a
// slotted child came before the shadow content around it and an unshown fallback was printed). A closed shadow
// root is not reachable from the page (`shadowRoot` is null): its host's light children stay what is read.
const isSlotElement = (n: Node): boolean =>
  n.nodeType === Node.ELEMENT_NODE &&
  (n as Element).localName === 'slot' &&
  typeof (n as HTMLSlotElement).assignedNodes === 'function';

const pushFlat = (n: Node, out: Node[], keepHidden: boolean, depth: number): void => {
  // A slot assigned into another component's slot is followed to the nodes it carries (assignedNodes with
  // flatten); 16 levels is far past any real nesting.
  if (depth < 16 && isSlotElement(n)) {
    // A slot that is not shown (display: none, hidden) does not show what is assigned to it either.
    if (!keepHidden && !isContentVisible(n)) return;
    const a = (n as HTMLSlotElement).assignedNodes();
    for (const c of a.length ? a : n.childNodes) pushFlat(c, out, keepHidden, depth + 1);
    return;
  }
  out.push(n);
};

export const flatChildNodes = (
  n: Node,
  traverseShadowDom = true,
  keepHidden = false,
): Iterable<Node> => {
  if (!traverseShadowDom) return n.childNodes;
  const sr = n.nodeType === Node.ELEMENT_NODE ? (n as Element).shadowRoot : null;
  const base = sr ? sr.childNodes : n.childNodes;
  let slot = false;
  for (const c of base) {
    if (isSlotElement(c)) {
      slot = true;
      break;
    }
  }
  if (!slot) return base;
  const out: Node[] = [];
  for (const c of base) pushFlat(c, out, keepHidden, 0);
  return out;
};

// Whether the flat tree under `el` holds a shadow host or a slot, the parts that innerText and textContent do not
// read (Chrome's innerText walks the node tree: T288 measured 36 characters of body.innerText on a page that
// showed 30 links from shadow roots).
export const hasShadowContent = (el: Element): boolean => {
  if (el.shadowRoot) return true;
  const w = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if ((n as Element).shadowRoot || isSlotElement(n)) return true;
  }
  return false;
};

// --- DOM helpers (Section 20) ---

// An <article> replaces the container only when it dominates the container's
// text (>=0.5) or dwarfs every sibling <article> 3x. Ported from
// @page2ai/core 0.1.4 pickContentRoot: querySelector('article') returns the
// FIRST match in document order, and design systems spend the tag on cards and
// teasers, so on card-grid pages (Astro/Starlight indexes, blog homes) the old
// selector chain returned a ~155-char card. Here the root scopes SPA-readiness
// measurement, details expansion and tab discovery, so a card root made the
// SPA gate misread a fully-rendered static page as empty and wait out its full
// budget. Thresholds and their measurements: page2ai-core basic-renderer.ts.
const ARTICLE_DOMINANCE = 0.5;
const ARTICLE_DWARFS_SIBLINGS = 3;

const roughContentLength = (el: Element): number =>
  ((((el as HTMLElement).innerText ?? el.textContent) || '').replace(/\s+/g, ' ').trim()).length;

export const getPrimaryContentRoot = (): Element => {
  const container =
    document.querySelector('main') ||
    document.querySelector('[role="main"]') ||
    document.body;
  const articles = Array.from(container.querySelectorAll('article'))
    .map((a) => ({ el: a, n: roughContentLength(a) }))
    .sort((x, y) => y.n - x.n);
  if (articles.length) {
    const best = articles[0]!;
    const containerLen = roughContentLength(container);
    const runnerUp = articles[1]?.n ?? 0;
    const dominatesContainer = containerLen > 0 && best.n / containerLen >= ARTICLE_DOMINANCE;
    const dwarfsSiblings = runnerUp > 0 && best.n / runnerUp >= ARTICLE_DWARFS_SIBLINGS;
    if (dominatesContainer || dwarfsSiblings) return best.el;
  }
  return container;
};

export const isInsideDangerousNavigationArea = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
  return Boolean(
    (el as Element).closest(
      'header, nav, aside, summary, #drawer, [id*="drawer" i], [class*="drawer" i], [data-mobile-nav], [data-mobile-nav-tab], [aria-label*="navigation" i], [aria-label*="Primary navigation" i]',
    ),
  );
};

// --- Icon fonts, cut boxes and live regions (P2A-063, P2A-064) ---

// A font that draws an icon from a word set in it (a ligature: `home`, `help_outline`, `keyboard_arrow_down`) or
// from a private-use code point. What such an element holds is the icon's name, not words a reader sees: Material
// Symbols draw an icon from its textual name by ligatures or from its code point
// (https://developers.google.com/fonts/docs/material_symbols). Matched on the first family of the element's computed
// font-family, as the page declares it: Search Console sets 'Google Symbols' and 'Material Icons Extended' on
// aria-hidden spans beside the real label (measured T275). Fonts that draw from ::before content never reach the
// walk; those that put code points in the text are caught by isPrivateUseOnly.
const ICON_FONT_FAMILY_RE =
  /^["']?(?:google[ _-]?symbols|(?:google[ _-]?)?material[ _-]?(?:icons|symbols)(?:[ _-][\w ]+)?)["']?$/i;
export const isIconFontElement = (el: Element): boolean => {
  const first = (getCachedComputedStyle(el).fontFamily || '').split(',')[0] || '';
  return ICON_FONT_FAMILY_RE.test(first.trim());
};

// U+E000-U+F8FF and planes 15-16 carry no standard meaning (https://www.unicode.org/faq/private_use.html): icon fonts
// draw their glyphs there. Only a text node made of nothing else is treated as an icon; text that mixes them with
// letters stays (legacy CJK fonts map characters there too, P2A-020).
const PRIVATE_USE_ONLY_RE =
  /^[\s\u200B-\u200D\u2060\uFEFF]*(?:[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}][\s\u200B-\u200D\u2060\uFEFF]*)+$/u;
export const isPrivateUseOnly = (s: string | null | undefined): boolean => !!s && PRIVATE_USE_ONLY_RE.test(s);

// An element whose text is all set in an icon font: the icon itself. One that also holds an element set in another
// font is not; the walk goes into it and leaves out only the icon text (isIconText).
export const isIconGlyphElement = (el: Element): boolean => {
  if (!isIconFontElement(el) || el.childElementCount > 8) return false;
  for (const d of el.querySelectorAll('*')) {
    if (cleanInline(d.textContent || '') && !isIconFontElement(d)) return false;
  }
  return true;
};

// A text node an icon font draws, or one made of private-use glyphs only.
export const isIconText = (n: Node): boolean => {
  if (isPrivateUseOnly(n.textContent)) return true;
  const p = n.parentElement;
  return !!p && isIconFontElement(p);
};

// The name an icon gives itself (`<span class="material-icons" role="img" aria-label="Delete">delete</span>`): used
// in place of its glyph, never its ligature word.
export const getIconOwnName = (el: Element): string =>
  el.getAttribute('aria-hidden') === 'true' ? '' : cleanInline(el.getAttribute('aria-label') || '');

// A box at most 1 px in a direction whose overflow is cut or clipped: the visually hidden pattern (sr-only, WebAIM's
// off-screen class, Search Console's tooltips: 1 x 1 px at x = -10000, and its route announcer: 88 x 1 px at
// y = -1000, measured T275/T276). `both` asks for 1 x 1: a collapsed accordion panel is 0 px tall but full width,
// and it is content. Layout exists on the live page only, so a copy in another document never matches.
export const isClippedTinyBox = (el: Element, both: boolean): boolean => {
  if (!el.isConnected || el.ownerDocument !== document) return false;
  const s = getCachedComputedStyle(el);
  if (s.display === 'none' || s.display === 'contents') return false;
  const r = el.getBoundingClientRect();
  const tiny = both ? r.width <= 1 && r.height <= 1 : r.width <= 1 || r.height <= 1;
  if (!tiny) return false;
  const cut = (v: string): boolean => v === 'hidden' || v === 'clip';
  return cut(s.overflowX) || cut(s.overflowY) || (!!s.clip && s.clip !== 'auto') || (!!s.clipPath && s.clipPath !== 'none');
};

const LIVE_REGION_ROLES = new Set(['status', 'alert', 'log', 'marquee', 'timer']);
export const isLiveRegion = (el: Element): boolean => {
  const live = (el.getAttribute('aria-live') || '').trim().toLowerCase();
  return live === 'polite' || live === 'assertive' ||
    LIVE_REGION_ROLES.has((el.getAttribute('role') || '').trim().toLowerCase());
};

export const isSkippable = (
  el: Node | null | undefined,
  config: Pick<
    ResolvedConfig,
    'skipSelectors' | 'includeVisibleAriaHiddenText' | 'minAriaHiddenTextLength'
  >,
): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as Element;
  if (config.skipSelectors.some((s) => element.matches(s))) return true;
  if (element.getAttribute('aria-hidden') === 'true') {
    if (!config.includeVisibleAriaHiddenText) return true;
    const t = cleanInline(element.textContent || '');
    if (!(t.length >= config.minAriaHiddenTextLength && /[\p{L}\p{N}]/u.test(t))) return true;
    // Hidden from assistive technology and cut to a 1 x 1 px box: nobody perceives it (P2A-064). aria-hidden text
    // is kept on the premise that it is visibly rendered (E-370); this one is not.
    if (isClippedTinyBox(element, true)) return true;
  }
  // A live region cut to a 1 px box speaks to screen readers only: an SPA's route announcer («Page indexing» after
  // in-app navigation), «Loading…». Not page content (P2A-064).
  if (isLiveRegion(element) && isClippedTinyBox(element, false)) return true;
  if (isIconGlyphElement(element)) return true;
  return false;
};

export const getVisibleText = (el: Node | null | undefined): string => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE || !isVisible(el)) return '';
  const element = el as HTMLElement;
  return cleanBlock(element.innerText || element.textContent || '');
};

export const getOwnText = (el: Element): string =>
  [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => cleanInline(n.textContent))
    .filter(Boolean)
    .join(' ');

// A copy of a page node made in a document of its own, which has no browsing context, so the browser loads
// nothing for it. node.cloneNode(true) puts the copy in the page's own document, and Chrome then fetches a lazy
// image the page has not loaded yet and requests the page's video and audio again (T137, Chrome headless,
// no-store server: 3 requests for such a copy, 0 for this one, and the same innerText). The extension and the
// agent script make no network request, and that includes requests the browser makes for their copies.
let inertDoc: Document | null = null;
export const inertCopy = <T extends Node>(node: T): T => {
  inertDoc ??= document.implementation.createHTMLDocument('');
  return inertDoc.importNode(node, true);
};

export const getButtonText = (btn: Element): string => {
  const c = inertCopy(btn) as unknown as HTMLElement;
  c.querySelectorAll('svg, path').forEach((n) => n.remove());
  return cleanInline(
    c.innerText ||
      c.textContent ||
      btn.getAttribute('aria-label') ||
      btn.getAttribute('title') ||
      (btn as HTMLButtonElement).value ||
      '',
  );
};

// The label a reader sees on a button, for the Markdown: text of visible descendants only, read from the live
// DOM (no copy, so no network, E-405), with a space where a block-level box ends. getButtonText reads a copy
// that has no layout, so its innerText is textContent: block spans glued («Alpha titlefile.json») and hidden
// text came along (P2A-025). Tab discovery keeps getButtonText; only the rendered label changes. Falls back to
// getButtonFallbackLabel when nothing visible is there (an icon button named by a hidden span or aria-label).
const LABEL_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IMG', 'PICTURE', 'CANVAS']);
export const getVisibleLabelText = (root: Element): string => {
  let out = '';
  const walk = (n: Node, depth: number): void => {
    // The flat tree: a label in a shadow root names the control (P2A-088).
    for (const c of flatChildNodes(n)) {
      if (c.nodeType === Node.TEXT_NODE) {
        // An icon's glyph is not part of the label (P2A-063): `help_outline`, U+E152.
        if (!isIconText(c)) out += c.textContent || '';
        continue;
      }
      if (c.nodeType !== Node.ELEMENT_NODE) continue;
      const e = c as Element;
      if (LABEL_SKIP_TAGS.has(e.tagName.toUpperCase()) || !isContentVisible(e)) continue;
      if (isIconGlyphElement(e)) {
        const nm = getIconOwnName(e);
        if (nm) out += ` ${nm} `;
        continue;
      }
      if (e.tagName === 'BR') {
        out += ' ';
        continue;
      }
      if (depth > 60) {
        out += ` ${e.textContent || ''} `;
        continue;
      }
      const block = !/^(?:inline|contents|ruby)/.test(getCachedComputedStyle(e).display || 'inline');
      if (block) out += ' ';
      walk(e, depth + 1);
      if (block) out += ' ';
    }
  };
  walk(root, 0);
  // Icon spans often hold a zero-width space (Mintlify): with the box spaces around it, it read as a doubled
  // space («English  |»). ZWJ (U+200D) stays: emoji sequences need it.
  return cleanInline(out.replace(ZERO_WIDTH_RE, ''));
};

export const ZERO_WIDTH_RE = /[​⁠﻿]/g;

// The name a control states in its attributes: aria-labelledby, then aria-label, then title. accname 1.2 puts the
// first two before the name from content and title after it (https://www.w3.org/TR/accname-1.2/, step 2), so they
// are read when the visible text is empty once icon glyphs are left out. Before, an icon-only control was named by
// its glyph: `[Button: notifications]` for «Unread messages: 11» (P2A-063).
export const getAttributeName = (el: Element): string => {
  const ids = (el.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
  if (ids.length) {
    const t = cleanInline(
      ids
        .map((id) => {
          const r = el.ownerDocument.getElementById(id);
          if (!r) return '';
          // A control that lists itself (react-aria: aria-labelledby="<own id> <label id>") brings its own
          // aria-label, then its content, as accname does for the node being named.
          if (r === el) return cleanInline(el.getAttribute('aria-label') || '') || getVisibleLabelText(el);
          return getVisibleLabelText(r) || r.textContent || '';
        })
        .join(' '),
    );
    if (t) return t;
  }
  return cleanInline(el.getAttribute('aria-label') || '') || cleanInline(el.getAttribute('title') || '');
};

export const getButtonLabel = (btn: Element): string =>
  getVisibleLabelText(btn) || getAttributeName(btn) || getButtonFallbackLabel(btn);

export const getButtonFallbackLabel = (btn: Element): string => {
  const t = getButtonText(btn);
  if (t) return t;
  const a = cleanInline(btn.getAttribute('aria-label') || '');
  if (a) return a;
  const ti = cleanInline(btn.getAttribute('title') || '');
  if (ti) return ti;
  const id = cleanInline(btn.id || '');
  if (id) return `button#${id}`;
  const hp = btn.getAttribute('aria-haspopup');
  if (hp) return `icon-only ${hp} button`;
  return 'button';
};

export const findEnclosingHref = (el: Element | null | undefined): string => {
  if (!el) return '';
  const a = el.closest('a[href]');
  return a ? absUrl(a.getAttribute('href') || '') : '';
};

export const isDropdownButton = (btn: Node | null | undefined): boolean => {
  if (!btn || btn.nodeType !== Node.ELEMENT_NODE) return false;
  const element = btn as Element;
  const h = element.getAttribute('aria-haspopup');
  const r = element.getAttribute('role') || '';
  return h === 'menu' || h === 'listbox' || h === 'dialog' || r === 'combobox';
};

// The aggressive profile clicks dropdown triggers to read their panels. A
// `aria-haspopup="dialog"` trigger opens a dialog (Share, Report, a Delete
// confirmation), not a menu, so it is rendered as a dropdown marker but never
// clicked (BL-24, D10).
export const isClickableDropdownTrigger = (btn: Node | null | undefined): boolean =>
  isDropdownButton(btn) && (btn as Element).getAttribute('aria-haspopup') !== 'dialog';

// --- Listboxes and ARIA headings (P2A-065, P2A-066) ---

const firstRole = (el: Element): string =>
  ((el.getAttribute('role') || '').trim().split(/\s+/)[0] || '').toLowerCase();

// An option the listbox does not show: parked off the page (Search Console: y = -99818) or squeezed to no height
// (its «Rows per page» options are 0 px tall; measured T276). Live layout only.
const isParkedOption = (el: Element): boolean => {
  if (!el.isConnected || el.ownerDocument !== document) return false;
  const r = el.getBoundingClientRect();
  return r.width <= 1 || r.height <= 1 || r.right + window.scrollX <= 0 || r.bottom + window.scrollY <= 0;
};

// A listbox that shows only its chosen option (a select-only combobox's list, a page-size picker) is written as its
// value: every option used to print one per line, and which one was chosen was lost (P2A-065). aria-selected is
// compared exactly, as Chrome reads it (E-853). null for any other listbox, which renders as before.
export const getCollapsedListboxValue = (lb: Element): string | null => {
  if (firstRole(lb) !== 'listbox') return null;
  const opts = [...lb.querySelectorAll('[role="option"]')];
  if (opts.length < 2) return null;
  const sel = opts.filter((o) => o.getAttribute('aria-selected') === 'true');
  if (!sel.length || !opts.some((o) => !sel.includes(o) && isParkedOption(o))) return null;
  return cleanInline(sel.map((o) => getVisibleLabelText(o) || cleanInline(o.textContent || '')).join(', '));
};

export const getListboxMarker = (lb: Element, value: string): string => {
  const name = getAttributeName(lb);
  return name ? `[Listbox: ${name} | selected: ${value}]` : `[Listbox | selected: ${value}]`;
};

// `role="heading"` makes any element a heading; its level is aria-level, 2 when it has none (WAI-ARIA 1.2, heading).
// 0 for anything else, and for h1-h6, which carry their own level (P2A-066).
export const getAriaHeadingLevel = (el: Element): number => {
  if (firstRole(el) !== 'heading' || /^H[1-6]$/.test(el.tagName)) return 0;
  const n = parseInt(el.getAttribute('aria-level') || '', 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 6) : 2;
};

export const isNavigationLikeButton = (btn: Node | null | undefined): boolean => {
  if (!btn || btn.nodeType !== Node.ELEMENT_NODE) return true;
  const element = btn as Element;
  if (
    element.hasAttribute('data-href') ||
    element.hasAttribute('href') ||
    element.closest('a[href]') ||
    element.getAttribute('aria-haspopup') ||
    isDropdownButton(element) ||
    isInsideDangerousNavigationArea(element)
  ) {
    return true;
  }
  const hl = [
    element.getAttribute('data-url'),
    element.getAttribute('data-to'),
    element.getAttribute('data-path'),
  ]
    .filter(Boolean)
    .join(' ');
  return /^\/|https?:\/\//i.test(hl);
};

// --- Tab-click safety vocabulary (BL-19 round 2) ---

// Lowercased class tokens. classList also works on SVG elements, where
// className is an SVGAnimatedString and a regex over it matches nothing.
export const classTokens = (el: Element): string[] =>
  [...(el.classList || [])].map((t) => t.toLowerCase());

// A token that marks the selected member of a set (`active`, `is-selected`,
// `tab--active`, `ui-tabs-active`, `Mui-selected`). Whole tokens only: the old
// substring test also matched `inactive`, `interactive` and `btn-primary`.
export const isSelectionToken = (t: string): boolean =>
  /^(?:is-|has-)?(?:active|selected|current)$/.test(t) ||
  (/[-_](?:active|selected|current)$/.test(t) && !/^(?:non|not|un|in)[-_]/.test(t)) ||
  /^(?:active|selected|current)[-_]/.test(t);

export const isMarkedSelected = (el: Element): boolean =>
  el.getAttribute('aria-selected') === 'true' ||
  el.getAttribute('data-state') === 'active' ||
  el.getAttribute('data-active') === 'true' ||
  (el.hasAttribute('data-selected') && el.getAttribute('data-selected') !== 'false') ||
  classTokens(el).some(isSelectionToken);

// Parent in the composed tree: across a shadow root to its host.
export const composedParent = (el: Element): Element | null => {
  if (el.parentElement) return el.parentElement;
  const r = el.getRootNode();
  // nodeType, not instanceof: a node from another frame has another realm's ShadowRoot.
  return r.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in r ? (r as ShadowRoot).host : null;
};

const NON_TAB_ROLES = new Set([
  'radio', 'checkbox', 'switch', 'menuitem', 'menuitemradio', 'menuitemcheckbox',
  'option', 'slider', 'spinbutton', 'treeitem', 'gridcell', 'link',
]);
const TOGGLE_DATA_STATES = new Set(['on', 'off', 'checked', 'unchecked', 'indeterminate']);

// A control that belongs to another widget type: a toggle button, a radio or
// checkbox (Radix ToggleGroup items are role=radio or aria-pressed with
// data-state on/off), a menu item, a pagination or stepper item, a carousel
// slide picker. ARIA tabs say "selected" with aria-selected, never with these.
// One such button makes its whole sibling group a non-tab widget.
export const isNonTabWidgetControl = (el: Element): boolean => {
  if (NON_TAB_ROLES.has((el.getAttribute('role') || '').toLowerCase())) return true;
  if (el.hasAttribute('aria-pressed')) return true;
  if (TOGGLE_DATA_STATES.has((el.getAttribute('data-state') || '').toLowerCase())) return true;
  const cur = (el.getAttribute('aria-current') || '').toLowerCase();
  if (cur === 'page' || cur === 'step') return true;
  return ['data-bs-slide-to', 'data-slide-to', 'data-bs-slide', 'data-slide'].some((a) => el.hasAttribute(a));
};

// A click on these opens or invokes something instead of switching a panel:
// disclosure, accordion, collapse and popover triggers (aria-expanded or
// data-state open/closed on anything but a tab), HTML invoker buttons
// (command/commandfor: show-modal, close, toggle-popover; popovertarget), and
// a button with a form OWNER — an ancestor <form> or the one form="id" names
// anywhere in the document; the IDL `form` sees both (D8).
export const isActionInvoker = (el: Element): boolean => {
  const isTab = (el.getAttribute('role') || '').toLowerCase() === 'tab';
  if (!isTab && el.hasAttribute('aria-expanded')) return true;
  const ds = (el.getAttribute('data-state') || '').toLowerCase();
  if (!isTab && (ds === 'open' || ds === 'closed' || ds === 'expanded' || ds === 'collapsed')) return true;
  if (['command', 'commandfor', 'popovertarget', 'popovertargetaction'].some((a) => el.hasAttribute(a))) {
    return true;
  }
  return el.tagName === 'BUTTON' && (el as HTMLButtonElement).form != null;
};

const CAROUSEL_TOKEN =
  /^(?:carousel|carousel-indicators|slider|slideshow|slides|swiper|slick|splide|glide|embla|flickity|owl-carousel|owl-dots)(?:$|[-_])/;
const DIALOG_FOOTER_TOKEN = /(?:modal|dialog)[-_]{0,2}(?:footer|actions)(?:$|[-_])/;

// Containers no tab strip lives in: a carousel (APG and Splide give slide
// pickers role=tablist/tab, and a slide change looks like a revealed panel),
// a dialog footer or an alert dialog (Cancel/Save in any language).
export const isInsideNonTabWidget = (el: Element): boolean => {
  let n: Element | null = el;
  for (let i = 0; i < 12 && n; i++) {
    if (/carousel|slide/i.test(n.getAttribute('aria-roledescription') || '')) return true;
    if ((n.getAttribute('role') || '').toLowerCase() === 'alertdialog') return true;
    const toks = classTokens(n);
    if (toks.some((t) => CAROUSEL_TOKEN.test(t) || DIALOG_FOOTER_TOKEN.test(t))) return true;
    if (n.tagName === 'FOOTER' && n.closest('dialog, [role="dialog"], [aria-modal="true"]')) return true;
    n = composedParent(n);
  }
  return false;
};

// Safety check uses isDiscoverablyVisible (off-viewport tabs are valid).
export const isProbablyUnsafeTabButton = (
  btn: Element,
  config: Pick<ResolvedConfig, 'unsafeTabButtonTextPatterns'>,
): boolean => {
  const t = getButtonText(btn).normalize('NFC');
  const tp = cleanInline(btn.getAttribute('type') || '').toLowerCase();
  if (tp === 'submit' || tp === 'reset') return true;
  if ((btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') {
    return true;
  }
  if (btn.closest('form') || isNavigationLikeButton(btn) || !isDiscoverablyVisible(btn)) {
    return true;
  }
  if (isActionInvoker(btn) || isNonTabWidgetControl(btn) || isInsideNonTabWidget(btn)) return true;
  // Code-toolbar chrome (theme toggle, copy) and page-feedback widgets are
  // never content tabs. Text patterns cannot catch these: devsite localizes
  // the labels («Тёмная тема кода»), so the check is structural. Clicking a
  // theme toggle also MUTATES the reader's persisted site preference (#11).
  if (btn.closest('pre, devsite-code, [class*="devsite-code"]')) return true;
  // Feedback/rating widgets: devsite's thumbs live under <devsite-thumb-rating>
  // (measured live — no "feedback" in any ancestor class, which is how the
  // first version of this rule missed them). A button that carries real tab
  // semantics is exempt, so a genuine tab widget on a page ABOUT a feedback
  // product is still captured (panel review, T79).
  const semanticTab = btn.getAttribute('role') === 'tab' || btn.hasAttribute('aria-controls');
  if (
    !semanticTab &&
    btn.closest('devsite-feedback, devsite-thumb-rating, [class*="feedback"], [class*="thumb-rating"]')
  ) {
    return true;
  }
  return config.unsafeTabButtonTextPatterns.some((p) => p.test(t));
};

export const getDirectLabelText = (inp: Element): string => {
  const labels: string[] = [];
  if (inp.id) {
    const eid = window.CSS && CSS.escape ? CSS.escape(inp.id) : inp.id.replace(/"/g, '\\"');
    document.querySelectorAll<HTMLLabelElement>(`label[for="${eid}"]`).forEach((l) =>
      labels.push(cleanInline(l.innerText || l.textContent)),
    );
  }
  const pl = inp.closest('label');
  if (pl) labels.push(cleanInline(pl.innerText || pl.textContent));
  return [...new Set(labels.filter(Boolean))].join(' / ');
};

// --- Anchor helpers (Section 21) ---

export const findFirstImgInAnchor = (a: Element): HTMLImageElement | null => {
  const q: Element[] = [...a.children];
  while (q.length) {
    const n = q.shift();
    if (!n || n.nodeType !== Node.ELEMENT_NODE) continue;
    if (n.tagName === 'IMG') return n as HTMLImageElement;
    if (n.tagName === 'PICTURE') {
      const i = n.querySelector('img');
      if (i) return i;
    }
    if (['NOSCRIPT', 'SCRIPT', 'STYLE', 'A'].includes(n.tagName)) continue;
    if (n.children) q.push(...n.children);
  }
  return null;
};

export const isAnchorContentOnlyImage = (a: Element): boolean => {
  const walk = (n: Node): boolean => {
    if (n.nodeType === Node.TEXT_NODE) return cleanInline(n.textContent).length > 0;
    if (n.nodeType !== Node.ELEMENT_NODE) return false;
    if (['IMG', 'PICTURE', 'SOURCE', 'NOSCRIPT', 'SCRIPT', 'STYLE', 'SVG'].includes((n as Element).tagName)) {
      return false;
    }
    for (const c of n.childNodes) if (walk(c)) return true;
    return false;
  };
  for (const c of a.childNodes) if (walk(c)) return false;
  return true;
};

// A button, an image and a form control are boxes of their own: two chips side by side are two labels (cursor.com's
// model table printed `AgentThinking`), two logos two names (`AnthropicAnthropic`), a flag and its country two words.
const EDGE_BOX_TAGS = new Set([
  'button', 'img', 'picture', 'svg', 'video', 'audio', 'canvas', 'iframe', 'object', 'embed', 'input', 'select',
  'textarea',
]);

// White space or a box edge at the start (or the end) of a node, where the page shows a gap.
export const hasEdgeGap = (n: Node, end: boolean): boolean => {
  if (n.nodeType === Node.ELEMENT_NODE) {
    if (EDGE_BOX_TAGS.has((n as Element).localName)) return true;
    const d = getCachedComputedStyle(n as Element).display || 'inline';
    if (!d.startsWith('inline') && d !== 'contents') return true;
  }
  const t = n.textContent || '';
  return end ? /\s$/.test(t) : /^\s/.test(t);
};

// Parts joined as the page spaces them: a space only where the source has white space or a box edge between two
// parts; parts[starts[k]...] came from nodes[k]. Used inside a <table> cell (P2A-137), where innerText gave the
// page's spacing until 1.7.15: joined with a space each, `0<span>/12</span>` came out `0 / 12`, `[1]` (a citation
// whose brackets are spans) `[ 1 ]`. Elsewhere the inline renderer still joins with a space (P2A-138).
export const joinAsSpaced = (parts: string[], nodes: Node[], starts: number[]): string => {
  let out = '';
  let gap = false;
  nodes.forEach((n, k) => {
    const end = k + 1 < nodes.length ? starts[k + 1]! : parts.length;
    if (starts[k] === end) {
      // A node that printed nothing: white space the page shows is a gap (`UTI<span>&nbsp;</span>conformation`,
      // Wikipedia's infobox labels); a hidden element is not on the page, and an element with words that printed
      // nothing (a screen-reader-only label) leaves no gap of its own. A <br> is a line break: in a link label, which
      // has no line, it is a space (`Simultaneous outgoing<br>connections` read `outgoingconnections` in Cloudflare's
      // limits table).
      const t = n.textContent || '';
      const el = n.nodeType === Node.ELEMENT_NODE ? (n as Element) : null;
      if (el ? el.tagName === 'BR' || (/^\s+$/.test(t) && isContentVisible(el)) : /\s/.test(t)) gap = true;
      return;
    }
    for (let i = starts[k]!; i < end; i++) {
      if (out && (i > starts[k]! || gap || hasEdgeGap(n, false))) out += ' ';
      out += parts[i];
    }
    gap = hasEdgeGap(n, true);
  });
  return out;
};

// `spaced`: join the parts as the page spaces them (joinAsSpaced), for a link inside a <table> cell.
export const collectAnchorText = (el: Element, spaced = false): string => {
  const parts: string[] = [];
  const seen: Node[] = [];
  const starts: number[] = [];
  // The flat tree: a label kept in a custom element's shadow root names the link (P2A-088).
  for (const c of flatChildNodes(el)) {
    if (spaced) {
      seen.push(c);
      starts.push(parts.length);
    }
    if (c.nodeType === Node.TEXT_NODE) {
      // An icon's glyph is not part of the link text: `home Overview` was printed for «Overview» (P2A-063).
      if (isIconText(c)) continue;
      const t = cleanInline(c.textContent);
      if (t) parts.push(t);
    } else if (c.nodeType === Node.ELEMENT_NODE) {
      const child = c as Element;
      const tag = child.tagName;
      if (['NOSCRIPT', 'SCRIPT', 'STYLE'].includes(tag)) continue;
      // A hidden part is not in the link's name: a `hidden` «(opens in new tab)» span, or a visibility:hidden
      // copy of the label that a tab keeps to reserve its bold width («Overview Overview», P2A-025).
      if (!isContentVisible(child)) continue;
      if (isIconGlyphElement(child)) {
        const nm = getIconOwnName(child);
        if (nm) parts.push(nm);
        continue;
      }
      if (tag === 'IMG') {
        const alt = cleanInline(child.getAttribute('alt') || '');
        if (alt) parts.push(alt);
        continue;
      }
      if (tag === 'PICTURE') {
        const i = child.querySelector('img');
        if (i) {
          const alt = cleanInline(i.getAttribute('alt') || '');
          if (alt) parts.push(alt);
        }
        continue;
      }
      if (tag === 'SVG') {
        const al = cleanInline(child.getAttribute('aria-label') || '');
        if (al) parts.push(al);
        continue;
      }
      const sub = collectAnchorText(child, spaced);
      if (sub) parts.push(sub);
    }
  }
  return cleanInline(spaced ? joinAsSpaced(parts, seen, starts) : parts.join(' '));
};

// --- Pseudo-elements / math / meta (Sections 23, 35) ---

export const getPseudoContent = (el: Element, pseudo: '::before' | '::after'): string => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
  try {
    const s = window.getComputedStyle(el, pseudo);
    let c = s.getPropertyValue('content') || '';
    if (!c || c === 'none' || c === 'normal') return '';
    c = c.trim();
    if ((c.startsWith('"') && c.endsWith('"')) || (c.startsWith("'") && c.endsWith("'"))) {
      c = c.slice(1, -1);
    }
    if (/counter\(|counters\(/i.test(c)) return '';
    return cleanInline(c);
  } catch {
    return '';
  }
};

export const isRedundantListPseudoMarker = (
  pt: string | null | undefined,
  lt: 'ul' | 'ol' | null,
): boolean => {
  const t = cleanInline(pt || '');
  if (!t) return true;
  if (lt === 'ul') return /^[•·∙●○◦▪▫■□\-–—*]+$/.test(t);
  if (lt === 'ol') return /^(\d+[\.)]?|[a-zA-Z][\.)]?|[ivxlcdm]+[\.)]?)$/i.test(t);
  return false;
};

export const isMathContainer = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as Element;
  if (element.tagName === 'MATH' || element.tagName === 'MJX-CONTAINER') return true;
  const cls = element.className;
  return typeof cls === 'string' && /\b(katex|katex-display|MathJax|mjx-)/.test(cls);
};

export const getMathTex = (el: Element): string | null => {
  const ann = el.querySelector('annotation[encoding*="tex" i], annotation[encoding*="latex" i]');
  if (ann) {
    const t = (ann.textContent || '').trim();
    if (t) return t;
  }
  const al = (el.getAttribute('aria-label') || '').trim();
  if (al) return al;
  const da = (
    el.getAttribute('data-mathml') ||
    el.getAttribute('data-tex') ||
    el.getAttribute('data-original') ||
    ''
  ).trim();
  return da || null;
};

export const getMeta = (sel: string, attr = 'content'): string => {
  const el = document.querySelector(sel);
  return el ? cleanInline(el.getAttribute(attr)) : '';
};

// --- Click / settle (Section 24) ---

export const waitForDomToSettle = (
  root: Element | null,
  tMs: number,
  sMs: number,
): Promise<void> =>
  new Promise((resolve) => {
    let finished = false;
    let st: ReturnType<typeof setTimeout> | null = null;
    const target = root && root.nodeType === Node.ELEMENT_NODE ? root : document.body;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (st) clearTimeout(st);
      clearTimeout(mt);
      ob.disconnect();
      resolve();
    };
    const ob = new MutationObserver(() => {
      if (st) clearTimeout(st);
      st = setTimeout(finish, sMs);
    });
    const mt = setTimeout(finish, tMs);
    ob.observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
  });

// Scrolls into viewport before clicking, so off-screen tabs work.
export const clickAndWait = async (
  btn: HTMLElement,
  root: Element | null,
  tMs: number,
  sMs: number,
): Promise<void> => {
  await ensureElementInViewport(btn);
  const w = waitForDomToSettle(root || document.body, tMs, sMs);
  btn.click();
  await w;
  await sleep(80);
};
