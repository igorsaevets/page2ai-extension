// A heading's self-link and a code frame's screen-reader label (P2A-103): the extension's twin of @page2ai/core 0.4.29
// (P2A-095, `isHeadingSelfLink` and `isCodeFrameSrLabel` in core's src/node/basic-renderer.ts). Until 1.7.7 the
// extension wrote Starlight's «Section titled “…”» as a list item after every heading, the `¶` of MkDocs and Sphinx
// after the heading's text, and Expressive Code's «Terminal window» as a quoted line over a terminal frame and as the
// fence's title, while every other Page2AI surface had dropped them since T315.
//
// Self-link. Docs frameworks add a link to the heading it stands in or beside, so a reader can copy the section's
// address; what it holds is decoration a browser shows as an icon on hover or not at all (an sr-only «Section titled»,
// Docusaurus' zero-width space, `¶`, `#`). The sign is the link's target and place, as in core, not a class name or
// the layout: its href is a fragment (`#id`) naming the heading (the heading's id, the link's own id or name, an empty
// anchor element right before the heading, or the section or wrapper the heading opens), and the link is inside the
// heading beside words of the heading's own, or it is the heading's next or previous element. A link holding all of
// the heading's words (Fumadocs, rehype-autolink-headings' «wrap») is the heading itself and stays a link, and so does
// a link to another place («Back to top», a table of contents). The layout cannot tell these apart: a hover anchor is
// laid out like any icon link, and the sr-only text is the same pattern as an icon link's only name, which must stay.
//
// Code frame label. Expressive Code names a terminal frame for screen readers: «Terminal window» in a visually hidden
// span of the frame's <figcaption>, beside the title span. Text that is visually hidden inside the caption of a figure
// holding code is that kind of label (the fence's language says what it says): core knows it by the utility class,
// the extension also by the layout, a box cut to 1 x 1 px (isClippedTinyBox), which a copy outside the page lacks, so
// the class stays the sign there. Elsewhere such text can be the only name a reader gets and is kept.

import { isClippedTinyBox, isContentVisible } from './dom';

const HEADING_TAG_RE = /^H[1-6]$/;
// Elements whose text is not the heading's words (core's SKIP_TAGS).
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'HEAD', 'TITLE',
  'SELECT', 'DATALIST', 'TEXTAREA', 'IFRAME', 'OBJECT', 'EMBED', 'AUDIO', 'VIDEO',
]);
// An element that shows nothing: no text and nothing drawn (an `<a name>` or `<span id>` left as an anchor target).
const DRAWN_TAGS = 'img, picture, svg, video, audio, iframe, canvas, object, embed, input, select, textarea, hr';
const isEmptyMark = (e: Element): boolean =>
  !/\S/.test(e.textContent || '') && !e.matches(DRAWN_TAGS) && !e.querySelector(DRAWN_TAGS);

// Letters or digits in box outside `skip`, buttons and elements that are not shown left out: a button's label («Copy
// Anchor Link» beside a heading's linked text) is a control, not the heading's words.
const wordsBeside = (box: Element, skip: Element | null): boolean => {
  const walk = (n: Node): boolean => {
    if (n === skip) return false;
    if (n.nodeType === Node.TEXT_NODE) return /[\p{L}\p{N}]/u.test(n.textContent || '');
    if (n.nodeType !== Node.ELEMENT_NODE) return false;
    const e = n as Element;
    if (e.tagName === 'BUTTON' || SKIP_TAGS.has(e.tagName.toUpperCase()) || !isContentVisible(e)) return false;
    return [...e.childNodes].some(walk);
  };
  return [...box.childNodes].some(walk);
};

export const isHeadingSelfLink = (a: Element): boolean => {
  if (a.tagName !== 'A') return false;
  const href = (a.getAttribute('href') || '').trim();
  if (href.length < 2 || href[0] !== '#') return false;
  const frag = href.slice(1);
  let decoded = frag;
  try { decoded = decodeURIComponent(frag); } catch { /* a malformed escape: compare the fragment as written */ }
  // GitHub (also GitLab and Gitea) prefixes every id of rendered Markdown with «user-content-» and resolves `#x` to it:
  // a README heading's permalink is `<a id="user-content-x" aria-label="Permalink: …" href="#x">` beside the heading.
  const names = (id: string | null): boolean => {
    if (!id) return false;
    const bare = id.startsWith('user-content-') ? id.slice('user-content-'.length) : id;
    return id === frag || id === decoded || bare === frag || bare === decoded;
  };
  let heading = a.closest('h1, h2, h3, h4, h5, h6');
  const inside = !!heading;
  if (!heading) {
    const prev = a.previousElementSibling;
    const next = a.nextElementSibling;
    heading = prev && HEADING_TAG_RE.test(prev.tagName) ? prev : next && HEADING_TAG_RE.test(next.tagName) ? next : null;
  }
  if (!heading) return false;
  let target = names(heading.getAttribute('id')) || names(a.getAttribute('id')) || names(a.getAttribute('name'));
  for (let e: Element = heading, up = 0; !target && up < 3; up++) {
    // Empty elements right before e are anchor targets: Postmark's `<span id="…"></span><h2>`, the span of a Sphinx
    // label between `<section id>` and its heading. Anything else before e means e does not open its parent.
    let opensParent = true;
    for (let s = e.previousElementSibling; s && !target; s = s.previousElementSibling) {
      if (!isEmptyMark(s)) { opensParent = false; break; }
      target = names(s.getAttribute('id')) || names(s.getAttribute('name'));
    }
    const p = e.parentElement;
    if (target || !opensParent || !p) break;
    target = names(p.getAttribute('id'));
    e = p;
  }
  // The heading keeps words of its own without the link, or the link is its text (`inside` only tells where to look).
  return target && wordsBeside(heading, inside ? a : null);
};

const VISUALLY_HIDDEN_CLASS_RE = /(?:^|\s)(?:sr-only|visually-hidden|visuallyhidden|screen-reader-text|screen-reader-only)(?=\s|$)/;
const inCodeFigureCaption = (el: Element): boolean => {
  const fig = el.closest('figcaption')?.parentElement;
  return !!fig && fig.tagName === 'FIGURE' && !!fig.querySelector('pre');
};
export const isCodeFrameSrLabel = (el: Element): boolean => {
  // The class first (one test per element); the layout only for the caption and its children, so the walk does not
  // read a box per element or climb to the root per element.
  if (VISUALLY_HIDDEN_CLASS_RE.test(el.getAttribute('class') || '')) return inCodeFigureCaption(el);
  const nearCaption = el.tagName === 'FIGCAPTION' || el.parentElement?.tagName === 'FIGCAPTION';
  return nearCaption && isClippedTinyBox(el, true) && inCodeFigureCaption(el);
};

// The text of an element as textContent reads it, without the parts `drop` names: the heading's name for the title
// dedupe without its self-link (core does the same for its page-title match), a code title without the frame label.
export const textWithout = (el: Element, drop: (e: Element) => boolean): string => {
  let s = '';
  const walk = (n: Node): void => {
    if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE) { s += n.textContent || ''; return; }
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    if (drop(n as Element)) return;
    for (const c of n.childNodes) walk(c);
  };
  for (const c of el.childNodes) walk(c);
  return s;
};
