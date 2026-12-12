// DOM → Markdown renderer: inline/block rendering, forms, tables, code blocks,
// buttons and visual markers.
// Ported from Rev-032v2 prototype (Sections 23, 27-32).

import { BLOCK_TAGS, INDENT, INLINE_FORMATTING_TAGS } from '../constants';
import {
  absUrl,
  chooseCodeFence,
  classifyLink,
  cleanBlock,
  cleanInline,
  cleanMailtoTelLabel,
  escapeMd,
  isStepNumberLike,
  isWordPressNoiseLink,
  longestRun,
  sanitizeFormFieldValue,
  stripOuterBlankLines,
} from './utils';
import { detectDivTable, mayBeDivTable } from './div-table';
import type { DivTable } from './div-table';
import { isCodeFrameSrLabel, isHeadingSelfLink, textWithout } from './heading-links';
import {
  collectAnchorText,
  findEnclosingHref,
  flatChildNodes,
  findFirstImgInAnchor,
  getAriaHeadingLevel,
  getAttributeName,
  getButtonLabel,
  getCachedComputedStyle,
  getCollapsedListboxValue,
  getDirectLabelText,
  getIconOwnName,
  getListboxMarker,
  getMathTex,
  getOwnText,
  getPseudoContent,
  isAnchorContentOnlyImage,
  isContentVisible,
  isDecorativeAlt,
  isDecorativeImageSrc,
  isDropdownButton,
  isIconGlyphElement,
  isIconText,
  isMathContainer,
  isRedundantListPseudoMarker,
  getVisibleLabelText,
  isSkippable,
  joinAsSpaced,
  resolveLazyImageSrc,
  resolvePictureSrc,
  shouldSkipImage,
  ZERO_WIDTH_RE,
} from './dom';
import type { ExtractContext, FormFieldRecord, RenderOptions } from '../types';

type ResolvedRenderOptions = Required<RenderOptions>;

// The prototype's escapeMd read CONFIG.stripNoisyAttributesInLinkText globally;
// every escape in the renderer must keep that behavior.
const esc = (ctx: ExtractContext, t: string | null | undefined): string =>
  escapeMd(t, ctx.config.stripNoisyAttributesInLinkText);

// In a table cell an image is written as its alt text (ctx.tableCell, P2A-137). Only a decorative image (a spacer,
// an alt such as «icon») stays out: includeImages: false keeps images out of the page, and the alt in a cell is text,
// as @page2ai/core writes it in both modes (BACKLOG T176 (v): a flag in a country column, a check mark in a plan table).
const isDecorativeCellImage = (ctx: ExtractContext, src: string, alt: string): boolean =>
  isDecorativeImageSrc(src, ctx.config) || isDecorativeAlt(alt, ctx.config);

// --- Visual marker helpers (Section 23) ---

export const getElementImportanceNote = (ctx: ExtractContext, el: Element): string => {
  if (!ctx.flags.visualImportanceEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return '';
  if (/^H[1-6]$/.test(el.tagName)) return '';
  const s = getCachedComputedStyle(el);
  const fs = parseFloat(s.fontSize || '0');
  const fwRaw = s.fontWeight || '400';
  const fw = fwRaw === 'bold' ? 700 : fwRaw === 'normal' ? 400 : parseInt(fwRaw, 10) || 400;
  const n: string[] = [];
  if (fs >= ctx.config.minLargeFontPx) n.push(`large-font:${Math.round(fs)}px`);
  if (fw >= ctx.config.minBoldWeight) n.push(`bold:${fw}`);
  return n.length ? `<!-- AI_STYLE: ${n.join(', ')} -->` : '';
};

// Long aria-hidden text → plain text without marker.
export const getAriaHiddenVisualNote = (ctx: ExtractContext, el: Element): string => {
  if (!ctx.flags.ariaHiddenMarkersEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return '';
  if (el.getAttribute('aria-hidden') !== 'true') return '';
  const t = cleanInline(el.textContent || '');
  if (!t || !/[\p{L}\p{N}]/u.test(t)) return '';
  // Short markers (step numbers, badges, percentages) keep AI_VISUAL_ONLY.
  if (
    t.length <= ctx.config.longAriaHiddenThreshold &&
    (isStepNumberLike(t) || /^[\d.,]+%?$/.test(t) || /^\$[\d.,]+[KkMm]?$/.test(t))
  ) {
    return '<!-- AI_VISUAL_ONLY: element has aria-hidden="true" but is visually rendered -->';
  }
  return '';
};

export const getStepNumberNote = (ctx: ExtractContext, el: Element): string => {
  if (!ctx.flags.stepMarkersEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return '';
  const t = cleanInline(el.textContent || '');
  if (!isStepNumberLike(t)) return '';
  return `<!-- AI_STEP_MARKER: ${t} -->`;
};

export const isBadge = (ctx: ExtractContext, el: Element): boolean => {
  if (!ctx.flags.badgesEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return false;
  if (el.tagName !== 'SPAN' && el.tagName !== 'DIV') return false;
  const cls = el.className;
  if (typeof cls !== 'string' || !ctx.config.badgeClassPattern.test(cls)) return false;
  const t = cleanInline(el.textContent || '');
  return Boolean(t && t.length <= ctx.config.maxBadgeTextLength);
};

// --- Inline rendering (Section 27) ---

export const renderInlineChildren = (
  ctx: ExtractContext,
  el: Element,
  skipTags?: Set<string>,
  level = 0,
): string =>
  renderInlineNodes(
    ctx,
    flatChildNodes(el, ctx.config.traverseShadowDom, ctx.config.includeHiddenMeaningfulText),
    skipTags,
    level,
  );

export const renderInlineNodes = (
  ctx: ExtractContext,
  nodes: Iterable<Node>,
  skipTags?: Set<string>,
  level = 0,
): string => {
  const { config } = ctx;
  const parts: string[] = [];
  const seen: Node[] = [];
  const starts: number[] = [];
  for (const child of nodes) {
    if (ctx.tableCell) {
      seen.push(child);
      starts.push(parts.length);
    }
    if (child.nodeType === Node.TEXT_NODE) {
      if (isIconText(child)) continue;
      const t = cleanInline(child.textContent);
      if (t) parts.push(t.slice(0, config.maxTextNodeLength));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const c = child as HTMLElement;
    if (skipTags && skipTags.has(c.tagName)) continue;
    if (isIconGlyphElement(c)) {
      const nm = getIconOwnName(c);
      if (nm && isContentVisible(c)) parts.push(nm);
      continue;
    }
    // In a table cell an <svg> is its name: its aria-label, else its <title> (an svg's name in SVG-AAM), as innerText
    // printed the title until 1.7.15: a check mark in a plan table, cursor.com's capability chips («Agent»). Elsewhere
    // an <svg> is skipped (skipSelectors).
    if (ctx.tableCell && c.localName === 'svg') {
      if (c.getAttribute('aria-hidden') !== 'true' && isContentVisible(c)) {
        const nm = getIconOwnName(c) || cleanInline(c.querySelector(':scope > title')?.textContent || '');
        if (nm) parts.push(esc(ctx, nm));
      }
      continue;
    }
    if (isSkippable(c, config)) continue;
    // A heading's self-link and a code frame's screen-reader label are not page text (P2A-103).
    if (isHeadingSelfLink(c) || isCodeFrameSrLabel(c)) continue;
    if (!config.includeHiddenMeaningfulText && !isContentVisible(c)) continue;
    const tag = c.tagName;
    if (tag === 'BR') {
      parts.push('\n');
      continue;
    }
    const lbv = getCollapsedListboxValue(c);
    if (lbv !== null) {
      if (lbv) parts.push(getListboxMarker(c, lbv));
      continue;
    }
    // An <a> without href is not a link but «a placeholder for where a link might otherwise have been placed»
    // (HTML, the a element): it falls through to a button (role="button") or to its text. absUrl('') is the page's
    // own URL, so it used to print as a link to the page itself (P2A-067). href="" stays a link to the document.
    if (tag === 'A' && c.hasAttribute('href')) {
      const href = absUrl(c.getAttribute('href') || '');
      if (!href || isWordPressNoiseLink(href, config)) continue;
      const realImg = findFirstImgInAnchor(c);
      const onlyImg = realImg && isAnchorContentOnlyImage(c);
      if (realImg && onlyImg) {
        const alt = cleanInline(realImg.getAttribute('alt') || realImg.getAttribute('aria-label') || '');
        const src = resolveLazyImageSrc(realImg).src;
        if (ctx.tableCell ? isDecorativeCellImage(ctx, src, alt) : shouldSkipImage(src, alt, config)) continue;
        if (config.typeLinkedImages) {
          const cls = classifyLink(href, alt, true);
          if (cls.type === 'social') {
            parts.push(`[Social: ${esc(ctx, cls.label)}](${href})`);
            continue;
          }
          if (cls.type === 'linked-image') {
            parts.push(`[Linked Image: ${esc(ctx, cls.label)}](${href})`);
            continue;
          }
        }
        // In a table cell the image's alt is the link's text: an avatar that links to a profile. An image with no alt
        // in a link with no name (a logo) stays out, as innerText left it until 1.7.15 and as @page2ai/core 0.5.3
        // leaves it: Hacker News's logo and Wikipedia's infobox logo printed `[image](…)` (P2A-137).
        if (ctx.tableCell) {
          const name = alt || getAttributeName(c);
          if (name) parts.push(`[${esc(ctx, name)}](${href})`);
        } else if (src) parts.push(`[![${esc(ctx, alt || 'image')}](${src})](${href})`);
        else parts.push(`[image](${href})`);
        continue;
      }
      let text = collectAnchorText(c, ctx.tableCell);
      if (text && !cleanInline(text.replace(ZERO_WIDTH_RE, ''))) {
        // A heading's self-anchor whose only text is a zero-width space (Mintlify) is not a link a reader sees.
        if (href.split('#')[0] === location.href.split('#')[0] && href.includes('#')) continue;
        text = '';
      }
      // A link whose content was only an icon is named by its attributes (P2A-063).
      if (!text) text = getAttributeName(c);
      if (href.startsWith('mailto:') || href.startsWith('tel:')) {
        text = cleanMailtoTelLabel(href, text);
      }
      if (config.typeLinkedImages) {
        const cls = classifyLink(href, text, !!realImg);
        if (cls.type === 'social') {
          parts.push(`[Social: ${esc(ctx, cls.label)}](${href})`);
          continue;
        }
        if (cls.type === 'mailto' || cls.type === 'tel') {
          parts.push(`[${esc(ctx, cls.label)}](${href})`);
          continue;
        }
      }
      if (text && href) parts.push(`[${esc(ctx, text)}](${href})`);
      // In a table cell a link with neither text nor a name is left out, as innerText left it until 1.7.15 and as
      // @page2ai/core 0.5.3 leaves it: Hacker News's vote arrows printed `[link](…vote?id=…)` in every row (P2A-137).
      else if (href && !ctx.tableCell) parts.push(`[link](${href})`);
      continue;
    }
    if (tag === 'STRONG' || tag === 'B') {
      const t = renderInlineChildren(ctx, c, undefined, level + 1) || cleanInline(c.textContent);
      if (t) parts.push(`**${t}**`);
      continue;
    }
    if (tag === 'EM' || tag === 'I') {
      const t = renderInlineChildren(ctx, c, undefined, level + 1) || cleanInline(c.textContent);
      if (t) parts.push(`*${t}*`);
      continue;
    }
    if (tag === 'CODE') {
      const t = cleanInline(c.textContent);
      if (t) parts.push(`\`${t}\``);
      continue;
    }
    if (tag === 'IMG') {
      const alt = cleanInline(c.getAttribute('alt') || c.getAttribute('aria-label') || '');
      const { src, candidates } = resolveLazyImageSrc(c);
      if (ctx.tableCell) {
        if (alt && !isDecorativeCellImage(ctx, src, alt)) parts.push(esc(ctx, alt));
        continue;
      }
      if (shouldSkipImage(src, alt, config)) continue;
      if (alt || src) {
        parts.push(`![${esc(ctx, alt || 'image')}](${src})`);
        ctx.appendix.images++;
        if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
          parts.push(`<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
        }
      }
      continue;
    }
    if (tag === 'PICTURE') {
      const { src, candidates } = resolvePictureSrc(c);
      const ii = c.querySelector('img');
      const alt = ii ? cleanInline(ii.getAttribute('alt') || '') : '';
      if (ctx.tableCell) {
        if (alt && !isDecorativeCellImage(ctx, src, alt)) parts.push(esc(ctx, alt));
        continue;
      }
      if (shouldSkipImage(src, alt, config)) continue;
      if (src) {
        parts.push(`![${esc(ctx, alt || 'image')}](${src})`);
        ctx.appendix.images++;
        if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
          parts.push(`<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
        }
      }
      continue;
    }
    if (isMathContainer(c)) {
      const tex = getMathTex(c);
      if (tex) parts.push(`$${cleanInline(tex)}$`);
      continue;
    }
    // In a table cell a badge is its text, as a button is its label: a CVE table's status column printed
    // `[Badge: unaffected]` on every row; innerText and @page2ai/core print the text (P2A-137).
    if (!ctx.tableCell && isBadge(ctx, c)) {
      const t = cleanInline(c.textContent || '');
      if (t) parts.push(`[Badge: ${esc(ctx, t)}]`);
      continue;
    }
    if (
      tag === 'BUTTON' ||
      c.getAttribute('role') === 'button' ||
      c.getAttribute('role') === 'tab' ||
      c.getAttribute('role') === 'combobox'
    ) {
      const t = getButtonLabel(c);
      const eh = findEnclosingHref(c);
      if (ctx.tableCell) {
        // In a table cell a button is what it shows, as innerText wrote it until 1.7.15 and as @page2ai/core writes
        // it: a sortable column's header, an icon's title. `[Button: …]` filled cursor.com's and Google Trends' tables,
        // and the aria-label of a button that shows nothing is a control's name repeated on every row («Additional
        // model information», «Copy»), so it stays out (P2A-137).
        const shown = renderInlineChildren(ctx, c, undefined, level + 1);
        if (shown) parts.push(eh ? `[${shown}](${eh})` : shown);
        continue;
      }
      if (eh && t) parts.push(`[CTA Button: ${esc(ctx, t)}](${eh})`);
      else if (isDropdownButton(c)) parts.push(`[Dropdown Button: ${t}]`);
      else parts.push(`[Button: ${t}]`);
      continue;
    }
    if (INLINE_FORMATTING_TAGS.has(tag)) {
      // In a table cell an element whose content prints nothing prints nothing: its textContent is then a <style>'s
      // CSS (Wikipedia's TemplateStyles in an infobox cell printed `.mw-parser-output .plainlist ol,…`) or hidden
      // text, which innerText left out until 1.7.15 (P2A-137). Outside cells the fallback stays (BACKLOG T385 (l)).
      const t = renderInlineChildren(ctx, c, undefined, level + 1) || (ctx.tableCell ? '' : cleanInline(c.textContent));
      if (t) parts.push(t);
      continue;
    }
    // Any other element (a <div>, <p>, <section>, <label>, a custom element) renders its children the same way,
    // so the links, code and images inside it survive, its hidden parts stay out, and its words are joined to
    // the neighbours' with a space. It used to be printed through textContent, which glues text at every block
    // boundary («sentence.Docs»), drops link targets and keeps hidden text (P2A-025).
    const t = level > 60 ? cleanInline(c.textContent || '') : renderInlineChildren(ctx, c, undefined, level + 1);
    if (t) parts.push(t);
  }
  const joined = ctx.tableCell ? joinAsSpaced(parts, seen, starts) : parts.join(' ');
  return cleanInline(joined).replace(/\s+\n\s+/g, '\n');
};

// --- List items (P2A-025) ---
//
// An <li> renders in document order, the way @page2ai/core's renderListItem does: its inline content goes on the
// bullet line, and a paragraph or block inside it goes below, indented to the item's content column so a
// Markdown parser keeps it inside the item. React and Tailwind apps wrap item content in <div>s; the old item
// renderer printed every such wrapper through textContent and dropped a <pre>, <table>, <blockquote>,
// <details>, <figure> or <dl> that sat directly in the item.

type ItemSegment = { kind: 'text' | 'para' | 'block' | 'list'; lines: string[] };

// A wrapper that holds only inline content stays on the bullet line (`<li><div>text <a>link</a></div></li>`).
// One that holds block structure is walked like the item itself.
const LI_CONTAINER_TAGS = new Set([
  'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'NAV', 'MAIN', 'ADDRESS', 'HGROUP',
]);
const LI_BLOCK_CONTENT =
  'p, div, pre, table, ul, ol, dl, blockquote, figure, details, section, article, aside, header, footer, nav, ' +
  'main, address, form, fieldset, hr, h1, h2, h3, h4, h5, h6';
// Rendered by renderNode below the bullet.
const LI_BLOCK_TAGS = new Set([
  'PRE', 'TABLE', 'BLOCKQUOTE', 'DETAILS', 'FIGURE', 'DL', 'HR', 'FORM', 'FIELDSET', 'DIALOG',
]);
// A paragraph of its own inside the item. A heading inside an item is printed as its text, not as a `#` line:
// a feed or a sidebar of cards would otherwise put a heading per item into the page's outline.
const LI_PARA_RE = /^(?:P|H[1-6])$/;

// A custom element (its name has a hyphen) or a shadow host is a wrapper like a <div> when what it shows holds block
// structure: its light content, or its shadow root's (P2A-088: a step component's paragraph and code block went
// onto the bullet line, or were lost from a shadow root). One with a role is left to the inline renderer, which
// prints a button, tab or combobox as such. A block two shadow roots down is not looked for.
const isItemWrapper = (ctx: ExtractContext, c: Element): boolean => {
  if (LI_CONTAINER_TAGS.has(c.tagName)) {
    if (c.querySelector(LI_BLOCK_CONTENT)) return true;
  } else if (!c.tagName.includes('-') || c.hasAttribute('role')) {
    return false;
  } else if (c.querySelector(LI_BLOCK_CONTENT)) {
    return true;
  }
  const sr = ctx.config.traverseShadowDom ? c.shadowRoot : null;
  return Boolean(sr && sr.querySelector(LI_BLOCK_CONTENT));
};

// A wrapper whose walk would skip what renderNode does for it: an aria-hidden note, a captured tab or dropdown
// panel's marker, a math container. Those go to renderNode whole.
const isPlainItemContainer = (ctx: ExtractContext, c: Element, opts: ResolvedRenderOptions): boolean =>
  c.getAttribute('aria-hidden') !== 'true' &&
  !isMathContainer(c) &&
  !(opts.skipCapturedTabPanels &&
    (ctx.state.capturedTabPanelElements.has(c) || ctx.state.dedupSuppressedTabPanelElements.has(c))) &&
  !(opts.skipCapturedDropdownPanels && ctx.state.capturedDropdownPanelElements.has(c));

// An inline element (a <span>, <b>, <code>, <font>...) that holds a code block, a list, a table, a quote or a definition
// list cannot carry that block on the item's line: the inline renderer joins its lines with spaces (P2A-100). Chrome
// breaks the line around such a block and keeps the element's text before and after it on the lines around it, so the
// item flow takes the element's children in place: its text stays in the item's run and the block goes below the
// bullet. Core 0.5.2 keeps the same blocks (P2A-099). A link, a button or a label (not in this set), an element with a
// role (the inline renderer prints a button, tab or combobox as such) and an aria-hidden one keep the item's line, as
// in core. A paragraph or a <div> alone does not count: a <span> holding <div>s is often one flex row in Chrome.
const LI_INLINE_HOLDER_TAGS = new Set([
  'ABBR', 'ACRONYM', 'B', 'BDI', 'BDO', 'BIG', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD',
  'MARK', 'NOBR', 'OUTPUT', 'Q', 'RUBY', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'TIME', 'TT',
  'U', 'VAR',
]);
const LI_LINE_BREAKING_BLOCKS = 'pre, ul, ol, table, blockquote, dl';
const isItemBlockHolder = (ctx: ExtractContext, c: Element): boolean => {
  if (!LI_INLINE_HOLDER_TAGS.has(c.tagName) || c.hasAttribute('role')) return false;
  const sr = ctx.config.traverseShadowDom ? c.shadowRoot : null;
  if (!c.querySelector(LI_LINE_BREAKING_BLOCKS) && !(sr && sr.querySelector(LI_LINE_BREAKING_BLOCKS))) return false;
  // An icon or a badge is printed as such by the inline renderer, whatever it holds.
  return !isIconGlyphElement(c) && !isBadge(ctx, c);
};

const renderItemFlow = (
  ctx: ExtractContext,
  nodes: Iterable<Node>,
  depth: number,
  opts: ResolvedRenderOptions,
  segs: ItemSegment[],
  level = 0,
  // A list in an item nests one level deeper; a definition's list stays at its definition list's own level.
  listDepth = depth + 1,
): void => {
  const { config } = ctx;
  let run: Node[] = [];
  const flush = (): void => {
    if (!run.length) return;
    const t = renderInlineNodes(ctx, run);
    run = [];
    if (t) segs.push({ kind: 'text', lines: t.split('\n') });
  };
  // A block wrapper ends the line before and after it; an inline holder's children join the run in place.
  const walk = (list: Iterable<Node>, lvl: number): void => {
    for (const node of list) {
      if (node.nodeType !== Node.ELEMENT_NODE) {
        run.push(node);
        continue;
      }
      const c = node as HTMLElement;
      const t = c.tagName;
      if (isSkippable(c, config)) continue;
      if (!config.includeHiddenMeaningfulText && !isContentVisible(c)) continue;
      if (t === 'UL' || t === 'OL') {
        flush();
        segs.push({ kind: 'list', lines: renderNode(ctx, c, listDepth, opts) });
      } else if (LI_PARA_RE.test(t)) {
        flush();
        const p = renderInlineChildren(ctx, c);
        if (p) segs.push({ kind: 'para', lines: p.split('\n') });
      } else if (isItemWrapper(ctx, c)) {
        flush();
        if (lvl < 40 && isPlainItemContainer(ctx, c, opts)) {
          walk(flatChildNodes(c, config.traverseShadowDom, config.includeHiddenMeaningfulText), lvl + 1);
          flush();
        } else {
          segs.push({ kind: 'block', lines: renderNode(ctx, c, 0, opts) });
        }
      } else if (LI_BLOCK_TAGS.has(t)) {
        flush();
        segs.push({ kind: 'block', lines: renderNode(ctx, c, 0, opts) });
      } else if (lvl < 40 && isItemBlockHolder(ctx, c) && isPlainItemContainer(ctx, c, opts)) {
        walk(flatChildNodes(c, config.traverseShadowDom, config.includeHiddenMeaningfulText), lvl + 1);
      } else {
        run.push(c);
      }
    }
  };
  walk(nodes, level);
  flush();
};

// The first line of the item's content goes on the bullet line (a bare `-` under a line of text would be a setext
// underline); a block opened there continues at the exact content column, so a fence strips nothing from its
// code. Every later paragraph or block is set off by a blank line and indented to at least INDENT, the depth a
// nested list already uses. A nested list keeps the lines renderNode gave it (one INDENT deeper than the item), moved
// to the content column under a wider marker: under `10. ` three spaces are not enough for a CommonMark reader to nest
// it (P2A-026; @page2ai/core and turndown indent by the marker's width too). An item that opens with a list puts the
// list's first line on its marker line (`- - a`, as core writes it): until 1.7.13 such an item printed no marker, and
// its list nested under the item before it, or under nothing.
const emitListItem = (
  segs: ItemSegment[],
  pfx: string,
  marker: string,
): { lines: string[]; markerAt: number } => {
  const exact = pfx + ' '.repeat(marker.length + 1);
  const cont = pfx + ' '.repeat(Math.max(INDENT.length, marker.length + 1));
  const shift = ' '.repeat(cont.length - pfx.length - INDENT.length);
  const out: string[] = [];
  let markerAt = -1;
  for (const s of segs) {
    if (s.kind === 'list') {
      const lines = shift ? s.lines.map((l) => (l ? shift + l : l)) : s.lines;
      const k = markerAt < 0 ? lines.findIndex((l) => l.trim()) : -1;
      if (k < 0) {
        out.push(...lines);
        continue;
      }
      out.push(`${pfx}${marker} ${lines[k]!.trimStart()}`);
      markerAt = out.length - 1;
      out.push(...lines.slice(k + 1));
      continue;
    }
    const lines = s.lines.join('\n').split('\n');
    while (lines.length && !lines[0]!.trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
    if (!lines.length) continue;
    if (markerAt < 0) {
      const first = lines[0]!.trimStart();
      // `- ---` is a thematic break, not an item holding one.
      out.push(`${pfx}${marker} ${marker === '-' && /^-{3,}$/.test(first) ? '***' : first}`);
      markerAt = out.length - 1;
      const ind = s.kind === 'block' ? exact : cont;
      // An empty line stays empty; a line made of spaces is indented like the others, so a code line of spaces keeps
      // them (P2A-101); outside code the post-processing turns it into an empty line.
      for (const l of lines.slice(1)) out.push(l ? ind + l : '');
      continue;
    }
    if (out.length && out[out.length - 1] !== '') out.push('');
    for (const l of lines) out.push(l ? cont + l : '');
  }
  return { lines: out, markerAt };
};

// --- Definition lists (P2A-133, P2A-134) ---

// A definition (<dd>) is one `: ` line under its bold term. One that holds a code block, a list, a table, a quote, a
// definition list or a second paragraph cannot carry it there: until 1.7.14 the inline renderer joined all of it into
// that line, so every code example of a Sphinx API page (each function is a <dl> whose <dd> holds the description and
// the examples) came out as prose (P2A-133). Such a definition is walked like a list item's content; a definition that
// holds only text, one paragraph or <div> rows keeps its line as before. A <div> alone does not count: a row of <div>s is
// often one flex line (T379).
const DD_BLOCKS = 'pre, ul, ol, table, blockquote, dl';
const ddHoldsBlocks = (ctx: ExtractContext, dd: Element): boolean => {
  const has = (root: Element | ShadowRoot): boolean =>
    root.querySelector(DD_BLOCKS) !== null || root.querySelectorAll('p').length > 1;
  const sr = ctx.config.traverseShadowDom ? dd.shadowRoot : null;
  return has(dd) || Boolean(sr && has(sr));
};

// A definition that holds blocks. There is no definition list in CommonMark, so the blocks cannot be indented under the
// `: ` line (four spaces make a fence or a list a code block): its first paragraph keeps the `: ` mark, and every later
// paragraph or block follows at the definition list's own column, set off by blank lines, as @page2ai/core 0.5.2 walks
// such a <dd>. A definition that opens with a block prints no mark: the block follows its term.
const emitDefinition = (segs: ItemSegment[], pfx: string): string[] => {
  const out: string[] = [];
  for (const s of segs) {
    const lines = s.lines.join('\n').split('\n');
    while (lines.length && !lines[0]!.trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
    if (!lines.length) continue;
    if (!out.length && (s.kind === 'text' || s.kind === 'para')) {
      lines.forEach((l, i) => out.push(`${pfx}${i === 0 ? ': ' : '  '}${l}`));
      continue;
    }
    out.push('');
    // A list was rendered at the definition list's depth and carries its indentation; the rest gets the list's column.
    for (const l of lines) out.push(s.kind === 'list' || !l ? l : pfx + l);
  }
  return out;
};

// HTML lets a <div> wrap each term with its definitions (Tailwind's description lists): until 1.7.14 the extension
// printed only the list's own <dt> and <dd> children, so such a list came out empty (P2A-134).
const isDtOrDd = (n: Node): n is Element =>
  n.nodeType === Node.ELEMENT_NODE && ((n as Element).tagName === 'DT' || (n as Element).tagName === 'DD');
const isDlGroup = (ctx: ExtractContext, n: Node): n is Element =>
  n.nodeType === Node.ELEMENT_NODE &&
  (n as Element).tagName === 'DIV' &&
  [...flatChildNodes(n as Element, ctx.config.traverseShadowDom, ctx.config.includeHiddenMeaningfulText)].some(isDtOrDd);

// --- Form rendering (Section 28) ---

export const renderForm = (ctx: ExtractContext, form: HTMLFormElement, depth: number): string[] => {
  const { config } = ctx;
  const indent = INDENT.repeat(depth);
  const action = absUrl(form.getAttribute('action') || location.href);
  const method = (form.getAttribute('method') || 'GET').toUpperCase();
  const formName = form.getAttribute('name') || form.getAttribute('id') || '';
  const allControls = [...form.querySelectorAll<HTMLElement>('input, textarea, select, button')];
  const visibleFields: FormFieldRecord[] = [];
  const hiddenFields: FormFieldRecord[] = [];
  allControls.forEach((c) => {
    const tag = c.tagName.toLowerCase();
    const type = (c.getAttribute('type') || tag).toLowerCase();
    const ch = c.style && (c.style.display === 'none' || c.style.visibility === 'hidden');
    const isH = type === 'hidden' || ch;
    const fd: FormFieldRecord = {
      tag,
      type,
      label: getDirectLabelText(c),
      name: c.getAttribute('name') || '',
      placeholder: c.getAttribute('placeholder') || '',
      rawValue: c.getAttribute('value') || '',
      aria: c.getAttribute('aria-label') || '',
      text: cleanInline(c.innerText || c.textContent || ''),
      required: c.hasAttribute('required'),
      autocomplete: c.getAttribute('autocomplete') || '',
      sanitizedValue: '',
    };
    fd.sanitizedValue = sanitizeFormFieldValue(fd.name, fd.rawValue, type, config);
    if (isH) hiddenFields.push(fd);
    else visibleFields.push(fd);
  });
  const lines = [
    '',
    `${indent}<!-- AI: FORM START${formName ? ` — ${formName}` : ''} -->`,
    `${indent}**Form** — \`${method}\` → ${action}`,
  ];
  if (!visibleFields.length) lines.push(`${indent}- (no visible fields)`);
  else {
    visibleFields.forEach((f) => {
      const ll = f.label || f.placeholder || f.aria || f.text || f.name || '(unnamed)';
      const fl: string[] = [];
      if (f.required) fl.push('required');
      if (f.type && f.type !== f.tag) fl.push(f.type);
      else fl.push(f.tag);
      lines.push(`${indent}- **${esc(ctx, ll)}** (${fl.join(', ')})`);
    });
  }
  lines.push(`${indent}<!-- AI: FORM END -->`, '');
  ctx.appendix.forms.push({ action, method, formName, visibleFields, hiddenFields });
  return lines;
};

// --- Table rendering (Section 29) ---

// A cell of a <table> (renderTable) or of a table built without one (P2A-123; what counts as one: div-table.ts)
// renders through the inline renderer, so a link keeps its target and a bold value stays bold; a line break inside a
// cell becomes <br>. Its text is written as the page has it, as in a paragraph and in @page2ai/core (1.7.15 escaped
// every backslash and backtick of the cell's innerText). A pipe gets an odd number of backslashes before it: micromark
// (remark, MDX) reads `\\|` as an escaped backslash and a cell border, so a cell holding Java's `split("\\|")` lost
// its row's last cell (P2A-137, T385 probe).
const toTableCell = (md: string): string =>
  md.replace(/ /g, ' ').replace(/(\\*)\|/g, (_m, b: string) => `${b.length % 2 ? b : `${b}\\`}|`).replace(/\r?\n/g, '<br>').replace(/[ \t]+/g, ' ').trim();

// Elements whose rendering wraps their content (a link keeps its target, bold stays bold): never split inside them.
const CELL_INLINE_WRAPPERS = new Set(['A', 'B', 'STRONG', 'EM', 'I', 'CODE', 'BUTTON']);

// A <pre> in a cell: one code span per line, its lines kept as lines (blank ones too), as @page2ai/core writes it
// (codeLines). The inline renderer folded the block into one line, where innerText kept its lines until 1.7.15
// (P2A-137: Wikipedia's table of Markdown examples).
const preCellText = (pre: Element): string => {
  const ls = codeBlockText(codeElementOf(pre)).replace(/\r/g, '').split('\n');
  while (ls.length && !ls[0]!.trim()) ls.shift();
  while (ls.length && !ls[ls.length - 1]!.trim()) ls.pop();
  return ls
    .map((l) => {
      const t = l.trim();
      if (!t) return '';
      const fence = '`'.repeat(longestRun(t, '`') + 1);
      const pad = t.startsWith('`') || t.endsWith('`') ? ' ' : '';
      return `${fence}${pad}${t}${pad}${fence}`;
    })
    .join('\n');
};

// The lines of a cell as a reader sees them: a <br> or a block box starts a new line (renderInlineNodes joins
// those with a space; spinorama.org stacks one value per review with <br>).
const cellLines = (ctx: ExtractContext, el: Element, level = 0): string[] => {
  const out: string[] = [];
  let run: Node[] = [];
  const flush = () => {
    if (!run.length) return;
    const t = renderInlineNodes(ctx, run);
    if (t) out.push(t);
    run = [];
  };
  for (const n of flatChildNodes(el, ctx.config.traverseShadowDom, ctx.config.includeHiddenMeaningfulText)) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      const e = n as HTMLElement;
      if (e.tagName === 'BR') {
        flush();
        continue;
      }
      // An <svg> in a <table> cell is named by renderInlineNodes (its aria-label or <title>); skipSelectors drop it.
      if (ctx.tableCell && e.localName === 'svg') {
        run.push(n);
        continue;
      }
      if (isSkippable(e, ctx.config) || (!ctx.config.includeHiddenMeaningfulText && !isContentVisible(e))) continue;
      if (e.tagName === 'PRE') {
        flush();
        const code = preCellText(e);
        if (code) out.push(code);
        continue;
      }
      const d = getCachedComputedStyle(e).display;
      // In a <table> cell the cells of a table nested in it share their row's line (`a b<br>c d`), as innerText
      // wrote them until 1.7.15 (P2A-137); one line per nested cell split every row.
      const block = !d.startsWith('inline') && d !== 'contents' && !(ctx.tableCell && d === 'table-cell');
      if (level < 6 && !CELL_INLINE_WRAPPERS.has(e.tagName) && (block || e.querySelector('br'))) {
        flush();
        out.push(...cellLines(ctx, e, level + 1));
        continue;
      }
    }
    run.push(n);
  }
  flush();
  return out;
};

const renderCell = (ctx: ExtractContext, els: Element[]): string =>
  els
    .flatMap((e) => (CELL_INLINE_WRAPPERS.has(e.tagName) ? [renderInlineNodes(ctx, [e])] : cellLines(ctx, e)))
    .map(toTableCell)
    .filter(Boolean)
    .join('<br>');

// A row under display: none, visibility: hidden or `hidden`, up to its table, is not on the page; @page2ai/core leaves
// the same rows out (P2A-012). innerText reads a display: none row in full, so until 1.7.15 such a row printed (P2A-137).
const hiddenInTable = (ctx: ExtractContext, el: Element, table: Element): boolean => {
  if (ctx.config.includeHiddenMeaningfulText) return false;
  for (let e: Element | null = el; e && e !== table; e = e.parentElement) if (!isContentVisible(e)) return true;
  return false;
};

// A <table> cell is rendered like the rest of the page, as @page2ai/core renders one (P2A-010): a link keeps its target,
// code its backticks, bold its stars, and an image is written as its alt text. Until 1.7.15 a cell was its innerText,
// so every title in a list of links lost its link and a cell holding only an image came out empty (P2A-137).
// A shadow root and what a slot shows are read through flatChildNodes (P2A-088).
const renderTableCell = (ctx: ExtractContext, cell: HTMLElement): string => {
  // visibility: hidden keeps the cell's column and shows nothing in it.
  if (!ctx.config.includeHiddenMeaningfulText && !isContentVisible(cell)) return '';
  const was = ctx.tableCell;
  ctx.tableCell = true;
  try {
    const md = renderCell(ctx, [cell]);
    // A header cell's own bold is the header's: «**Name**» prints as «Name», as innerText printed it.
    return cell.tagName === 'TH' ? md.replace(/^\*\*((?:(?!\*\*).)+)\*\*$/, '$1') : md;
  } finally {
    ctx.tableCell = was;
  }
};

export const renderTable = (ctx: ExtractContext, table: HTMLTableElement, depth: number): string[] => {
  const lines: string[] = [];
  const pfx = INDENT.repeat(depth);
  const cap = table.querySelector(':scope > caption');
  if (cap) {
    const ct = cleanInline(cap.textContent || '');
    if (ct) lines.push('', `${pfx}**${escapeMd(ct)}**`);
  }
  const hs = table.querySelector(':scope > thead');
  const bss = [...table.querySelectorAll(':scope > tbody')];
  const fs = table.querySelector(':scope > tfoot');
  const hr = hs ? [...hs.querySelectorAll(':scope > tr')] : [];
  const br: Element[] = [];
  bss.forEach((tb) => br.push(...tb.querySelectorAll(':scope > tr')));
  const fr = fs ? [...fs.querySelectorAll(':scope > tr')] : [];
  let ar: Element[];
  if (hr.length || br.length || fr.length) ar = [...hr, ...br, ...fr];
  else {
    ar = [...table.querySelectorAll(':scope > tr')];
    if (!ar.length) ar = [...table.querySelectorAll('tr')];
  }
  const rd = ar
    .filter((tr) => !hiddenInTable(ctx, tr, table))
    .map((tr) =>
      [...tr.querySelectorAll<HTMLElement>(':scope > th, :scope > td')]
        // A display: none cell has no column, as on the page (a narrow layout drops a column this way).
        .filter((c) => ctx.config.includeHiddenMeaningfulText || getCachedComputedStyle(c).display !== 'none')
        .flatMap((c) => {
          const cs = Math.min(parseInt(c.getAttribute('colspan') || '1', 10) || 1, 20);
          const cells = [renderTableCell(ctx, c)];
          for (let i = 1; i < cs; i++) cells.push('');
          return cells;
        }),
    )
    // A row with no text in any cell is spacing, such as a header's border row: it printed as `| | | | |`.
    .filter((r) => r.some(Boolean));
  if (!rd.length) return lines;
  const mc = Math.max(...rd.map((r) => r.length));
  const nr = rd.map((r) => {
    const cp = [...r];
    while (cp.length < mc) cp.push('');
    return cp;
  });
  lines.push('');
  const h = nr[0]!;
  lines.push(`${pfx}| ${h.join(' | ')} |`);
  lines.push(`${pfx}| ${h.map(() => '---').join(' | ')} |`);
  nr.slice(1).forEach((r) => lines.push(`${pfx}| ${r.join(' | ')} |`));
  lines.push('');
  return lines;
};

export const renderDivTable = (ctx: ExtractContext, t: DivTable, depth: number): string[] => {
  const pfx = INDENT.repeat(depth);
  const grid = t.rows
    .map((r) =>
      r.flatMap((c) => [renderCell(ctx, c.els), ...Array<string>(Math.max(0, c.span - 1)).fill('')]),
    )
    .filter((r, i) => (t.header && i === 0) || r.some(Boolean));
  let width = t.columns;
  for (const r of grid) width = Math.max(width, r.length);
  for (const r of grid) while (r.length < width) r.push('');
  // A header cell's own bold is the header's: «**Name**» prints as «Name».
  const head = t.header ? grid.shift()!.map((h) => h.replace(/^\*\*(.+)\*\*$/, '$1')) : Array<string>(width).fill('');
  if (!grid.length) return [];
  return [
    '',
    `${pfx}<!-- AI: TABLE FROM LAYOUT: ${t.kind}, ${grid.length} rows x ${width} columns -->`,
    `${pfx}| ${head.join(' | ')} |`,
    `${pfx}| ${head.map(() => '---').join(' | ')} |`,
    ...grid.map((r) => `${pfx}| ${r.join(' | ')} |`),
    '',
  ];
};

// --- Code block metadata extraction (v1.1) ---
// Searches parent/sibling elements for language labels and titles that live
// outside the <pre>/<code> element itself \u2014 covers Docusaurus, Starlight,
// Shiki, Expressive Code, GitHub Docs, and other modern doc frameworks.

const KNOWN_LANGS = new Set([
  'bash', 'sh', 'shell', 'zsh', 'fish',
  'python', 'py', 'python3',
  'javascript', 'js', 'mjs', 'cjs',
  'typescript', 'ts', 'tsx', 'jsx',
  'json', 'jsonc', 'json5',
  'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg',
  'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less',
  'xml', 'xsl', 'svg',
  'go', 'golang', 'rust', 'rs',
  'java', 'kotlin', 'kt', 'scala', 'groovy',
  'c', 'cpp', 'cxx', 'h', 'hpp',
  'csharp', 'cs', 'fsharp', 'fs',
  'swift', 'objc',
  'ruby', 'rb', 'php', 'perl', 'pl', 'lua', 'r', 'dart',
  'elixir', 'ex', 'clojure', 'clj', 'haskell', 'hs', 'erlang', 'erl',
  'julia', 'jl', 'zig', 'nim', 'ocaml', 'ml', 'gleam', 'odin', 'v',
  'sql', 'mysql', 'postgresql', 'postgres', 'sqlite', 'plsql', 'tsql',
  'graphql', 'gql', 'protobuf', 'proto',
  'dockerfile', 'docker', 'makefile', 'make', 'cmake',
  'terraform', 'tf', 'hcl', 'nix',
  'powershell', 'ps1', 'pwsh', 'batch', 'bat', 'cmd',
  'text', 'txt', 'plaintext',
  'markdown', 'md', 'mdx',
  'latex', 'tex', 'matlab', 'octave',
  'mermaid', 'diff', 'patch',
  'http', 'curl', 'nginx', 'apache',
  'log', 'env', 'dotenv',
  'prisma', 'solidity', 'sol', 'wasm', 'wat',
  'assembly', 'asm', 'nasm',
  'wgsl', 'glsl', 'hlsl',
]);

const CODE_TITLE_SELECTORS = [
  'figcaption',
  '[data-code-title]', '[data-file-name]', '[data-title]', '[data-filename]',
  '[class*="codeBlockTitle"]', '[class*="code-block-title"]',
  '.remark-code-title',
  '[class*="code-title"]', '[class*="file-name"]', '[class*="fileName"]',
  '[class*="filename"]',
].join(',');

const CODE_LANG_SELECTORS = [
  '[data-testid="code-language"]',
  '[class*="language-label"]', '[class*="lang-label"]',
  '[class*="code-language"]', '[class*="lang-badge"]',
  '[class*="codeLanguage"]',
  '.code-header [class*="language"]',
  '.code-block-header [class*="lang"]',
].join(',');

const normalizeLang = (raw: string, strict = false): string => {
  const t = cleanInline(raw).trim();
  if (!t || t.length > 30) return '';
  const low = t.toLowerCase();
  if (KNOWN_LANGS.has(low)) return low;
  if (strict) return '';
  if (/^[a-z][a-z0-9_+#.-]*$/i.test(t) && t.split(/\s+/).length === 1 && t.length <= 16) return low;
  return '';
};

interface CodeBlockMeta {
  lang: string;
  title: string;
}

// The <code> inside a <pre> when it carries the block (the element @page2ai/core reads too), else the <pre>. A first
// <code> that holds less than half of the <pre>'s text is not the block's own: in a Sphinx grammar block it is one
// name inside a link, and docs.python.org's complex() production rules came out as `floatvalue` once a <pre> in a <dd>
// reached the code renderer (T383). Two <code>s side by side (one per line, or several names in a grammar block) leave
// the block to the <pre> as well: only the first line or name was printed.
const codeElementOf = (pre: Element): Element => {
  const codes = pre.querySelectorAll('code');
  const code = codes[0];
  if (!code) return pre;
  for (const c of codes) if (c !== code && !code.contains(c)) return pre;
  const own = (code.textContent || '').replace(/\s+/g, '').length;
  return own * 2 >= (pre.textContent || '').replace(/\s+/g, '').length ? code : pre;
};

const extractNearbyMeta = (pre: Element): CodeBlockMeta => {
  const codeEl = codeElementOf(pre);
  let lang = '';
  let title = '';

  const parent = pre.parentElement;
  const grandparent = parent?.parentElement;
  const chain: (Element | null | undefined)[] = [codeEl, pre, parent, grandparent];

  for (const e of chain) {
    if (!e) continue;
    if (!lang) {
      const dl = e.getAttribute('data-language') || e.getAttribute('data-lang');
      if (dl) lang = normalizeLang(dl);
    }
    if (!title) {
      const dt =
        e.getAttribute('data-title') ||
        e.getAttribute('data-file') ||
        e.getAttribute('data-filename') ||
        e.getAttribute('data-code-title');
      if (dt) title = cleanInline(dt).slice(0, 200);
    }
  }

  if (!lang) {
    for (const e of chain) {
      if (!e || typeof e.className !== 'string') continue;
      const m = e.className.match(/language-([a-z0-9_+#.-]+)/i);
      if (m) {
        lang = normalizeLang(m[1]!);
        if (lang) break;
      }
    }
  }

  if (!lang) {
    for (const e of chain) {
      if (!e || typeof e.className !== 'string') continue;
      if (/\bmermaid\b/i.test(e.className)) {
        lang = 'mermaid';
        break;
      }
    }
  }

  if (!lang && parent) {
    const searchRoots: Element[] = [parent];
    if (pre.previousElementSibling) searchRoots.push(pre.previousElementSibling);
    if (parent.previousElementSibling) searchRoots.push(parent.previousElementSibling);
    if (grandparent) searchRoots.push(grandparent);
    for (const root of searchRoots) {
      try {
        const el = root.matches(CODE_LANG_SELECTORS)
          ? root
          : root.querySelector(CODE_LANG_SELECTORS);
        if (el) {
          const n = normalizeLang(el.textContent || '');
          if (n) { lang = n; break; }
        }
      } catch { /* selector unsupported */ }
    }
  }

  if (!lang) {
    const candidates: (Element | null)[] = [
      pre.previousElementSibling,
      parent?.firstElementChild !== pre ? (parent?.firstElementChild ?? null) : null,
    ];
    for (const c of candidates) {
      if (!c || c === pre || c.querySelector('pre,code')) continue;
      const txt = cleanInline(c.textContent || '').trim();
      if (txt && txt.split(/\s+/).length === 1) {
        const n = normalizeLang(txt, true);
        if (n) { lang = n; break; }
      }
    }
  }

  if (!title && parent) {
    const searchRoots: (Element | null | undefined)[] = [parent, grandparent, pre];
    for (const root of searchRoots) {
      if (!root) continue;
      try {
        const tEl = root.querySelector(CODE_TITLE_SELECTORS) as HTMLElement | null;
        if (tEl) {
          // Expressive Code's «Terminal window» label is not the frame's title (P2A-103).
          const txt = isCodeFrameSrLabel(tEl) ? '' : cleanInline(textWithout(tEl, isCodeFrameSrLabel));
          if (txt && txt.length <= 200) {
            if (normalizeLang(txt, true) !== lang || !lang) {
              title = txt;
              break;
            }
          }
        }
      } catch { /* selector unsupported */ }
    }
    if (!title && parent.tagName === 'FIGURE') {
      const cap = parent.querySelector(':scope > figcaption');
      if (cap) {
        const txt = isCodeFrameSrLabel(cap) ? '' : cleanInline(textWithout(cap, isCodeFrameSrLabel));
        if (txt && txt.length <= 200) title = txt;
      }
    }
  }

  if (!title) {
    const preTitle = pre.getAttribute('title');
    if (preTitle) {
      const txt = cleanInline(preTitle);
      if (txt && txt.length <= 200) {
        if (normalizeLang(txt, true) !== lang || !lang) title = txt;
      }
    }
  }

  if (!lang && title) {
    const m = title.match(/\.([a-z0-9]+)(?:\s|:|$)/i);
    if (m) {
      const inferred = normalizeLang(m[1]!, true);
      if (inferred) lang = inferred;
    }
  }

  return { lang, title };
};

// --- Code block text (P2A-093) ---
//
// The text of a code block is the text Chrome copies from it: Ctrl+C and Selection.toString() both run Blink's
// TextIterator with unselectable content skipped. A line starts and ends at an element laid out as a block (its
// computed display, not floated or absolutely positioned), a <p> leaves a blank line after it, a <br> breaks the line,
// a table cell is followed by a tab, and text that is not displayed, is visibility: hidden or user-select: none (a
// line-number gutter) is left out. A block boundary adds a line break only where the text does not already stand at the
// start of a line. Expressive Code, the code blocks of every Starlight site, writes each line as a <div> and no newline
// character, and a blank line as <div>\n</div>, which innerText reads as two blank lines and Chrome copies as one.
// Until 1.7.3 the text was the candidate (`.line` spans, textContent, innerText) with the most leading indentation and,
// on a tie, textContent, so a block whose lines were not indented came out as one line (P2A-093; T305 measured 30
// layouts against Chrome's copy text: this walk matched 30, @page2ai/core's tag rule 21, 1.7.3 9, innerText 19).
// A block that is not rendered (a hidden ancestor, a closed tab panel) has no layout to read: there the walk goes by
// tags instead, a block tag starting a line and a <p> standing apart by a blank line, which is @page2ai/core's codeText
// rule (0.4.27, P2A-092), so both products give such a block the same lines.
const CODE_LINE_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
  'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'PRE',
  'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TFOOT', 'THEAD', 'TR', 'UL',
]);
const CODE_SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'SELECT', 'DATALIST', 'TEXTAREA', 'IFRAME', 'OBJECT',
  'EMBED', 'AUDIO', 'VIDEO',
]);

const walkCodeText = (root: Element, layout: boolean): string => {
  let s = '';
  // Line breaks the block boundaries met since the last text ask for: 1 starts a line, 2 leaves a blank line. None is
  // written before the first text or after the last.
  let want = 0;
  const put = (t: string): void => {
    if (!t) return;
    if (want && s) {
      let have = 0;
      for (let end = s.length; have < want && s.charCodeAt(end - 1) === 10; end--) have++;
      if (want > have) s += '\n'.repeat(want - have);
    }
    want = 0;
    s += t;
  };
  const walk = (n: Node, copied: boolean, boxless = false): void => {
    if (n.nodeType === Node.TEXT_NODE) {
      // A flex, grid or table container renders no whitespace-only text between its items: rehype-pretty-code and
      // other Shiki setups make <code> a grid of line spans with a newline character between them, which Chrome does
      // not copy (T305: a blank line after every line of two blocks on the T287 sample until this check).
      if (copied && !(boxless && !/\S/.test((n as Text).data))) put((n as Text).data);
      return;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const e = n as Element;
    const tag = e.tagName.toUpperCase();
    if (CODE_SKIP_TAGS.has(tag)) return;
    let before = 0;
    let after = 0;
    let cell = false;
    let own = copied;
    let itemsOnly = false;
    if (layout) {
      const cs = getCachedComputedStyle(e);
      const d = cs.display;
      if (d === 'none') return;
      itemsOnly = /^(?:inline-)?(?:flex|grid|table)$|^table-(?:row|row-group|header-group|footer-group)$/.test(d);
      own = cs.visibility === 'visible' && (cs.userSelect || cs.webkitUserSelect) !== 'none';
      if (tag === 'BR') {
        if (own) put('\n');
        return;
      }
      cell = d === 'table-cell';
      const block = d !== 'contents' && !d.startsWith('inline') && !d.startsWith('ruby') && !cell &&
        cs.float === 'none' && cs.position !== 'absolute' && cs.position !== 'fixed';
      if (block) {
        before = 1;
        after = tag === 'P' ? 2 : 1;
      }
    } else {
      if (e.hasAttribute('hidden') || (tag === 'DIALOG' && !e.hasAttribute('open'))) return;
      if (tag === 'BR') {
        put('\n');
        return;
      }
      cell = tag === 'TD' || tag === 'TH';
      before = after = tag === 'P' ? 2 : CODE_LINE_TAGS.has(tag) ? 1 : 0;
    }
    want = Math.max(want, before);
    for (const c of e.childNodes) walk(c, own, itemsOnly);
    want = Math.max(want, after);
    // A cell is followed by a tab, unless a block inside it ended the line: Chrome copies
    // `<td><div>a</div></td><td>b</td>` as "a\nb".
    const next = e.nextElementSibling;
    if (cell && next && !want) {
      const nextCell = layout ? getCachedComputedStyle(next).display === 'table-cell' : /^T[DH]$/.test(next.tagName.toUpperCase());
      if (nextCell) put('\t');
    }
  };
  let rootCopied = true;
  let rootItemsOnly = false;
  if (layout) {
    // Visibility and user-select inherit, so the block's own computed values hold what its ancestors set.
    const cs = getCachedComputedStyle(root);
    rootCopied = cs.visibility === 'visible' && (cs.userSelect || cs.webkitUserSelect) !== 'none';
    rootItemsOnly = /^(?:inline-)?(?:flex|grid|table)$|^table-(?:row|row-group|header-group|footer-group)$/.test(cs.display);
  }
  for (const c of root.childNodes) walk(c, rootCopied, rootItemsOnly);
  return s;
};

// The block's text as Chrome copies it; by tags when the block is not rendered, and by tags as well when the layout
// leaves nothing (every line user-select: none or visibility: hidden) while the block holds text: a code block is
// never printed empty.
export const codeBlockText = (el: Element): string => {
  const layout = el.getClientRects().length > 0;
  const text = walkCodeText(el, layout);
  return layout && !text.trim() ? walkCodeText(el, false) : text;
};

// --- Code block rendering (Section 30) ---

export const renderCodeBlock = (ctx: ExtractContext, el: Element): string[] => {
  const codeEl = codeElementOf(el);
  const normCode = (t: string): string => {
    const ls = String(t || '').replace(/\u00a0/g, ' ').replace(/\r/g, '').split('\n');
    while (ls.length && ls[0]!.trim() === '') ls.shift();
    while (ls.length && ls[ls.length - 1]!.trim() === '') ls.pop();
    return ls.join('\n');
  };
  // The <code> that carries the block, else the <pre> (codeElementOf).
  const text = normCode(codeBlockText(codeEl));
  if (!text.trim()) return [];

  const meta = extractNearbyMeta(el);
  const fence = chooseCodeFence(text);
  const infoParts: string[] = [];
  if (meta.lang) infoParts.push(meta.lang);
  if (meta.title) infoParts.push(`title="${meta.title.replace(/"/g, '\\"')}"`);
  const info = infoParts.join(' ');

  const lines = ['', `${fence}${info}`];
  text.split('\n').forEach((l) => lines.push(l));
  lines.push(fence, '');
  ctx.appendix.codeBlocks++;
  return lines;
};

// --- Button rendering (Section 31) ---

export const renderButton = (
  ctx: ExtractContext,
  btn: HTMLElement,
  depth: number,
  opts: ResolvedRenderOptions,
): string[] => {
  const lines: string[] = [];
  const pfx = INDENT.repeat(depth);
  const text = getButtonLabel(btn);
  const bid = btn.dataset.aiExporterButtonId || '';
  const did = btn.dataset.aiExporterDropdownId || '';
  const tp = ctx.state.tabPanelsByButtonId.get(bid);
  const dp = ctx.state.dropdownPanelsByButtonId.get(did);
  // Tab with captured panel content.
  if (tp && opts.expandTabs) {
    lines.push(`${pfx}[Tab Button: ${text}]`, '', `${pfx}<!-- AI: TAB PANEL START: ${text} -->`, '');
    if (tp.lines && tp.lines.length) lines.push(...tp.lines);
    else if (tp.text) lines.push(tp.text);
    lines.push('', `${pfx}<!-- AI: TAB PANEL END: ${text} -->`, '');
    return lines;
  }
  // Dropdown button.
  if (isDropdownButton(btn)) {
    const exp = btn.getAttribute('aria-expanded');
    const pop = btn.getAttribute('aria-haspopup') || 'menu';
    lines.push(
      `${pfx}[Dropdown Button: ${text} | popup:${pop}${exp !== null ? ` | expanded:${exp}` : ''}]`,
    );
    if (dp && opts.expandDropdowns) {
      lines.push('', `${pfx}<!-- AI: DROPDOWN PANEL START: ${text} -->`, '');
      if (dp.lines && dp.lines.length) lines.push(...dp.lines);
      lines.push('', `${pfx}<!-- AI: DROPDOWN PANEL END: ${text} -->`, '');
    }
    return lines;
  }
  // CTA button inside <a href>.
  const eh = findEnclosingHref(btn);
  if (eh && text) {
    lines.push(`${pfx}[CTA Button: ${esc(ctx, text)}](${eh})`);
    return lines;
  }
  // Known tab button without captured panel — still label as Tab Button.
  if (bid && ctx.state.knownTabButtonIds.has(bid)) {
    lines.push(`${pfx}[Tab Button: ${text}]`);
    return lines;
  }
  lines.push(`${pfx}[Button: ${text}]`);
  return lines;
};

// --- Main render (Section 32) ---

export const renderNode = (
  ctx: ExtractContext,
  node: Node,
  depth = 0,
  options: RenderOptions = {},
): string[] => {
  const { config } = ctx;
  const opts: ResolvedRenderOptions = {
    expandTabs: true,
    expandDropdowns: true,
    includeRegionMarkers: true,
    skipCapturedTabPanels: config.skipCapturedTabPanelsInMainRender,
    skipCapturedDropdownPanels: config.skipCapturedDropdownPanelsInMainRender,
    listType: null,
    listIndex: null,
    ...options,
  };
  const lines: string[] = [];
  if (depth > 120) return lines;
  if (node.nodeType === Node.TEXT_NODE) {
    if (isIconText(node)) return lines;
    const t = cleanInline(node.textContent);
    if (t) lines.push(t.slice(0, config.maxTextNodeLength));
    return lines;
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    for (const c of node.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
    return lines;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return lines;
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (isIconGlyphElement(el)) {
    const nm = getIconOwnName(el);
    if (nm && isContentVisible(el)) lines.push(`${INDENT.repeat(depth)}${nm}`);
    return lines;
  }
  if (isSkippable(el, config)) return lines;
  // Starlight's and GitHub's self-link stands beside the heading, not in it, and came out as a list item (P2A-103).
  if (isHeadingSelfLink(el) || isCodeFrameSrLabel(el)) return lines;
  if (!config.includeHiddenMeaningfulText && !isContentVisible(el)) return lines;
  if (opts.skipCapturedTabPanels && ctx.state.capturedTabPanelElements.has(el)) {
    lines.push('', '<!-- AI: TAB PANEL ORIGINAL LOCATION SKIPPED -->', '');
    return lines;
  }
  if (opts.skipCapturedTabPanels && ctx.state.dedupSuppressedTabPanelElements.has(el)) {
    lines.push('', '<!-- AI: TAB PANEL DUPLICATE OF A PANEL EXPORTED ABOVE (skipped) -->', '');
    return lines;
  }
  if (opts.skipCapturedDropdownPanels && ctx.state.capturedDropdownPanelElements.has(el)) {
    lines.push('', '<!-- AI: DROPDOWN PANEL ORIGINAL LOCATION SKIPPED -->', '');
    return lines;
  }
  const pfx = INDENT.repeat(depth);
  // The children the page shows (P2A-088): a shadow root's in place of the host's own, a slot's assigned nodes.
  const kids = (): Iterable<Node> =>
    flatChildNodes(el, config.traverseShadowDom, config.includeHiddenMeaningfulText);
  const importanceNote = getElementImportanceNote(ctx, el);
  const ariaHiddenNote = getAriaHiddenVisualNote(ctx, el);
  const stepNote = getStepNumberNote(ctx, el);

  if (el.getAttribute('aria-hidden') === 'true') {
    // Its visible text without icon glyphs, a space only where a block box ends (getVisibleLabelText, P2A-025):
    // textContent printed `help_outline` and glued block boundaries («IndexFetch the complete…», P2A-063).
    const vt = getVisibleLabelText(el);
    if (vt && /[\p{L}\p{N}]/u.test(vt)) {
      lines.push('');
      if (ariaHiddenNote) lines.push(ariaHiddenNote);
      if (stepNote) lines.push(stepNote);
      if (importanceNote) lines.push(importanceNote);
      lines.push(vt);
      lines.push('');
      return lines;
    }
  }

  const lbv = getCollapsedListboxValue(el);
  if (lbv !== null) {
    if (lbv) lines.push(`${pfx}${getListboxMarker(el, lbv)}`);
    return lines;
  }

  if (opts.includeRegionMarkers) {
    if (tag === 'HEADER') lines.push('', '<!-- AI: HEADER START -->', '');
    if (tag === 'FOOTER') lines.push('', '<!-- AI: FOOTER START -->', '');
    if (tag === 'MAIN') lines.push('', '<!-- AI: MAIN CONTENT START -->', '');
    if (tag === 'NAV') {
      const nl = el.getAttribute('aria-label') || getOwnText(el) || 'Navigation';
      lines.push('', `<!-- AI: NAVIGATION START: ${cleanInline(nl)} -->`, '');
    }
  }

  if (tag === 'FOOTER') {
    el.querySelectorAll('a[href]').forEach((a) => {
      const href = absUrl(a.getAttribute('href') || '');
      if (!href || isWordPressNoiseLink(href, config)) return;
      const ri = findFirstImgInAnchor(a);
      let text: string;
      if (ri && isAnchorContentOnlyImage(a)) {
        text = cleanInline(ri.getAttribute('alt') || ri.getAttribute('aria-label') || '');
      } else {
        text = collectAnchorText(a) || getAttributeName(a);
      }
      if (href.startsWith('mailto:') || href.startsWith('tel:')) {
        text = cleanMailtoTelLabel(href, text);
      }
      if (text || href) ctx.appendix.footerLinks.push({ text: text || '(image link)', href });
    });
  }

  if (isMathContainer(el)) {
    const tex = getMathTex(el);
    if (tex) {
      const isD =
        el.classList &&
        (el.classList.contains('katex-display') || el.getAttribute('display') === 'block');
      lines.push('');
      if (isD) lines.push('$$', cleanInline(tex), '$$');
      else lines.push(`$${cleanInline(tex)}$`);
      lines.push('');
      if (config.traverseShadowDom && el.shadowRoot) {
        for (const c of el.shadowRoot.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
      }
      return lines;
    }
  }
  if (tag === 'IFRAME') {
    if (config.extractIframeSources) {
      // absUrl('') is the page's own URL: an iframe without a source is not an embed of this page (P2A-067).
      const rawSrc = el.getAttribute('src') || el.getAttribute('data-src') || '';
      const src = rawSrc ? absUrl(rawSrc) : '';
      const title = cleanInline(el.getAttribute('title') || '');
      if (src) {
        lines.push(
          '',
          `${pfx}<!-- AI: IFRAME EMBED -->`,
          `${pfx}[Embedded iframe${title ? `: ${esc(ctx, title)}` : ''}](${src})`,
          '',
        );
        ctx.appendix.iframes.push({ src, title });
      }
    }
    return lines;
  }
  if (tag === 'PICTURE') {
    const { src, candidates } = resolvePictureSrc(el);
    const ii = el.querySelector('img');
    const alt = ii ? cleanInline(ii.getAttribute('alt') || '') : '';
    if (shouldSkipImage(src, alt, config)) return lines;
    if (src) {
      lines.push(`${pfx}![${esc(ctx, alt || 'image')}](${src})`);
      ctx.appendix.images++;
      if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
        lines.push(`${pfx}<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
      }
    }
    return lines;
  }
  if (tag === 'DL') {
    lines.push('');
    // The terms and definitions of <div> groups join the list's own; anything else in the list (a note, a heading, bare
    // text: browsers show it) is rendered where it stands, as core does. Until 1.7.14 both were dropped (P2A-134).
    const seq: Node[] = [];
    for (const n of kids()) {
      if (!isDlGroup(ctx, n)) seq.push(n);
      else if (config.includeHiddenMeaningfulText || isContentVisible(n)) {
        seq.push(...flatChildNodes(n, config.traverseShadowDom, config.includeHiddenMeaningfulText));
      }
    }
    // One blank line between a walked part and what follows; a list of text-only definitions prints what it always did.
    const gap = (): void => {
      if (lines[lines.length - 1] !== '') lines.push('');
    };
    let walked = false;
    // Where the current group's first term was written: a definition that walks blocks puts a blank line before it.
    let termAt = -1;
    for (const n of seq) {
      if (!isDtOrDd(n)) {
        if (n.nodeType !== Node.ELEMENT_NODE && n.nodeType !== Node.TEXT_NODE) continue;
        const r = renderNode(ctx, n, depth, opts);
        while (r.length && !r[0]!.trim()) r.shift();
        while (r.length && !r[r.length - 1]!.trim()) r.pop();
        if (!r.length) continue;
        gap();
        lines.push(...r, '');
        walked = true;
        termAt = -1;
        continue;
      }
      if (n.tagName === 'DT') {
        const t = renderInlineChildren(ctx, n);
        if (t) {
          if (termAt < 0) termAt = lines.length;
          lines.push(`${pfx}**${t}**`);
        }
        continue;
      }
      const at = termAt;
      termAt = -1;
      if (ddHoldsBlocks(ctx, n)) {
        const segs: ItemSegment[] = [];
        renderItemFlow(ctx, flatChildNodes(n, config.traverseShadowDom, config.includeHiddenMeaningfulText), depth, opts, segs, 0, depth);
        const only = segs.length === 1 && (segs[0]!.kind === 'text' || segs[0]!.kind === 'para') ? segs[0]! : null;
        // Nothing but text came out (a hidden <pre>): the definition keeps its line, as before.
        if (only) only.lines.forEach((l, k) => lines.push(`${pfx}${k === 0 ? ': ' : '  '}${l}`));
        else {
          const d = emitDefinition(segs, pfx);
          if (!d.length) continue;
          // The term starts its own paragraph: it does not run on from the definition above it.
          if (at > 0 && lines[at - 1] !== '') lines.splice(at, 0, '');
          if (d[0] === '') gap();
          lines.push(...(d[0] === '' ? d.slice(1) : d), '');
          walked = true;
        }
        continue;
      }
      const t = renderInlineChildren(ctx, n);
      if (t) t.split('\n').forEach((l, k) => lines.push(`${pfx}${k === 0 ? ': ' : '  '}${l}`));
    }
    if (walked) gap();
    else lines.push('');
    return lines;
  }
  if (tag === 'FIGURE') {
    lines.push('');
    for (const c of kids()) {
      if (c.nodeType === Node.ELEMENT_NODE && (c as Element).tagName === 'FIGCAPTION') {
        const ct = renderInlineChildren(ctx, c as Element);
        if (ct) lines.push(`${pfx}> *${ct}*`);
      } else {
        lines.push(...renderNode(ctx, c, depth, opts));
      }
    }
    lines.push('');
    return lines;
  }
  if (isBadge(ctx, el)) {
    const t = cleanInline(el.textContent || '');
    if (t) lines.push(`${pfx}[Badge: ${esc(ctx, t)}]`);
    return lines;
  }
  // A table built from <div>s renders as a table, not as one cell per line (P2A-123).
  if (config.rebuildLayoutTables && mayBeDivTable(el)) {
    const dt = detectDivTable(el);
    if (dt) {
      const tl = renderDivTable(ctx, dt, depth);
      if (tl.length) return [...lines, ...tl];
    }
  }

  // `role="heading"` with aria-level is a heading on any element (Search Console: <span role="heading"
  // aria-level="1">Page with redirect</span>, printed as plain text before, P2A-066).
  const ariaLevel = getAriaHeadingLevel(el);
  if (/^H[1-6]$/.test(tag) || ariaLevel) {
    const level = ariaLevel || Number(tag.slice(1));
    const t = renderInlineChildren(ctx, el) || cleanInline(el.innerText || el.textContent);
    if (t) {
      // #8 (port of core#9): while the title-dedupe window is open, the first
      // heading the walk meets is skipped when its normalized textContent
      // equals the synthetic title heading (textContent, not the rendered
      // markdown — escaping must not defeat the comparison). The window closes
      // at this first heading either way, so an identical heading later in the
      // page is content and always renders.
      let skipAsTitleDup = false;
      if (ctx.state.pendingTitleDedupe) {
        // The heading's name without its self-link: MkDocs' `<h1>Title<a href="#title">¶</a></h1>` is «Title».
        skipAsTitleDup = cleanInline(textWithout(el, isHeadingSelfLink)) === ctx.state.pendingTitleDedupe;
        ctx.state.pendingTitleDedupe = '';
      }
      if (!skipAsTitleDup) {
        lines.push('', `${'#'.repeat(level)} ${t}`, '');
        ctx.appendix.headings++;
      }
    }
  } else if (tag === 'PRE') {
    lines.push(...renderCodeBlock(ctx, el));
  } else if (tag === 'CODE') {
    if (!el.closest('pre')) {
      const t = config.preserveCodeWhitespace
        ? stripOuterBlankLines(el.textContent || '')
        : cleanInline(el.textContent || '');
      if (t) {
        if (t.includes('\n')) {
          const f = chooseCodeFence(t);
          lines.push('', f);
          t.split('\n').forEach((l) => lines.push(l));
          lines.push(f, '');
        } else {
          lines.push(`${pfx}\`${t}\``);
        }
      }
    }
  } else if (tag === 'P') {
    const t = renderInlineChildren(ctx, el);
    if (t) {
      lines.push('');
      if (ariaHiddenNote) lines.push(ariaHiddenNote);
      if (stepNote) lines.push(stepNote);
      if (importanceNote) lines.push(importanceNote);
      lines.push(t);
      lines.push('');
    }
  } else if (tag === 'A' && el.hasAttribute('href')) {
    // An <a> without href is not a link (P2A-067): it renders as a button (role="button") or as its content below.
    const href = absUrl(el.getAttribute('href') || '');
    if (!href || isWordPressNoiseLink(href, config)) return lines;
    const ri = findFirstImgInAnchor(el);
    const oi = ri && isAnchorContentOnlyImage(el);
    if (ri && oi) {
      const alt = cleanInline(ri.getAttribute('alt') || ri.getAttribute('aria-label') || '');
      const src = resolveLazyImageSrc(ri).src;
      if (shouldSkipImage(src, alt, config)) return lines;
      let rendered = false;
      if (config.typeLinkedImages) {
        const cls = classifyLink(href, alt, true);
        if (cls.type === 'social') {
          lines.push(`${pfx}- [Social: ${esc(ctx, cls.label)}](${href})`);
          ctx.appendix.links++;
          rendered = true;
        } else if (cls.type === 'linked-image') {
          lines.push(`${pfx}- [Linked Image: ${esc(ctx, cls.label)}](${href})`);
          ctx.appendix.links++;
          ctx.appendix.images++;
          rendered = true;
        }
      }
      if (!rendered) {
        if (src) {
          lines.push(`${pfx}- [![${esc(ctx, alt || 'image')}](${src})](${href})`);
          ctx.appendix.images++;
        } else {
          lines.push(`${pfx}- [${esc(ctx, alt || 'image')}](${href})`);
        }
        ctx.appendix.links++;
      }
    } else {
      let text = collectAnchorText(el);
      // A link whose content was only an icon is named by its attributes (P2A-063).
      if (!text) text = getAttributeName(el);
      if (href.startsWith('mailto:') || href.startsWith('tel:')) {
        text = cleanMailtoTelLabel(href, text);
      }
      // Skip generic empty links.
      if ((!text || text === 'link') && (href === '#' || href.endsWith('/#'))) return lines;
      if (config.typeLinkedImages) {
        const cls = classifyLink(href, text, !!ri);
        if (cls.type === 'social') {
          lines.push(`${pfx}- [Social: ${esc(ctx, cls.label)}](${href})`);
          ctx.appendix.links++;
          return lines;
        }
      }
      if (text && href) {
        lines.push(`${pfx}- [${esc(ctx, text)}](${href})`);
        ctx.appendix.links++;
      } else if (href) {
        lines.push(`${pfx}- [link](${href})`);
        ctx.appendix.links++;
      }
    }
  } else if (
    tag === 'BUTTON' ||
    el.getAttribute('role') === 'button' ||
    el.getAttribute('role') === 'tab' ||
    el.getAttribute('role') === 'combobox'
  ) {
    lines.push(...renderButton(ctx, el, depth, opts));
  } else if (tag === 'IMG') {
    const alt = cleanInline(el.getAttribute('alt') || el.getAttribute('aria-label') || '');
    const { src, candidates } = resolveLazyImageSrc(el);
    if (shouldSkipImage(src, alt, config)) return lines;
    if (alt || src) {
      lines.push(`${pfx}![${esc(ctx, alt || 'image')}](${src})`);
      ctx.appendix.images++;
      if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
        lines.push(`${pfx}<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
      }
    }
  } else if (tag === 'FORM') {
    return renderForm(ctx, el as HTMLFormElement, depth);
  } else if (tag === 'TABLE') {
    return renderTable(ctx, el as HTMLTableElement, depth);
  } else if (tag === 'LI') {
    const parentTag = el.parentElement ? el.parentElement.tagName : '';
    const listType = opts.listType || (parentTag === 'OL' ? 'ol' : 'ul');
    const pseudoB = config.includePseudoBeforeText ? getPseudoContent(el, '::before') : '';
    const pseudoA = config.includePseudoAfterText ? getPseudoContent(el, '::after') : '';
    const marker = listType === 'ol' ? `${opts.listIndex || 1}.` : '-';
    const incPB = pseudoB && !isRedundantListPseudoMarker(pseudoB, listType);
    const segs: ItemSegment[] = [];
    renderItemFlow(ctx, kids(), depth, opts, segs);
    // Pseudo-element text joins the item's first and last text, as it did when the item was one line.
    const textual = segs.filter((s) => s.kind === 'text' || s.kind === 'para');
    if (incPB) {
      const first = segs.find((s) => s.kind !== 'list');
      if (first && first.kind !== 'block') first.lines[0] = cleanInline(`${pseudoB} ${first.lines[0] ?? ''}`);
      else segs.unshift({ kind: 'text', lines: [cleanInline(pseudoB)] });
    }
    if (pseudoA) {
      const last = textual[textual.length - 1];
      if (last) last.lines[last.lines.length - 1] = cleanInline(`${last.lines[last.lines.length - 1] ?? ''} ${pseudoA}`);
      else segs.push({ kind: 'text', lines: [cleanInline(pseudoA)] });
    }
    const item = emitListItem(segs, pfx, marker);
    if (item.markerAt >= 0) {
      const notes = [ariaHiddenNote, stepNote, importanceNote].filter(Boolean).map((n) => `${pfx}${n}`);
      item.lines.splice(item.markerAt, 0, ...notes);
    }
    lines.push(...item.lines);
  } else if (tag === 'UL' || tag === 'OL') {
    // A list component's shadow <ul> shows the items slotted into it.
    const lis = [...kids()].filter(
      (c): c is Element => c.nodeType === Node.ELEMENT_NODE && (c as Element).tagName === 'LI',
    );
    for (let i = 0; i < lis.length; i++) {
      lines.push(
        ...renderNode(ctx, lis[i]!, depth, {
          ...opts,
          listType: tag === 'OL' ? 'ol' : 'ul',
          listIndex: i + 1,
        }),
      );
    }
  } else if (tag === 'BLOCKQUOTE') {
    const inner: string[] = [];
    for (const c of kids()) inner.push(...renderNode(ctx, c, depth, opts));
    const joined = inner.join('\n');
    if (joined.trim()) {
      lines.push('');
      joined.split('\n').forEach((l) => lines.push(`> ${l}`));
      lines.push('');
    }
  } else if (tag === 'DETAILS') {
    const se = el.querySelector(':scope > summary') || el.querySelector('summary');
    const st = se
      ? renderInlineChildren(ctx, se) ||
        cleanInline(se.textContent || 'Expandable details')
      : 'Expandable details';
    lines.push('', `<!-- AI: DETAILS START: ${st} -->`, `**Details:** ${st}`, '');
    for (const c of kids()) {
      if (c.nodeType === Node.ELEMENT_NODE && (c as Element).tagName === 'SUMMARY') continue;
      lines.push(...renderNode(ctx, c, depth, opts));
    }
    lines.push('', `<!-- AI: DETAILS END: ${st} -->`, '');
  } else {
    const ownBlock =
      BLOCK_TAGS.has(tag) &&
      !['DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV'].includes(tag);
    if (ownBlock) {
      const t = renderInlineChildren(ctx, el);
      if (t) {
        lines.push('');
        if (ariaHiddenNote) lines.push(ariaHiddenNote);
        if (stepNote) lines.push(stepNote);
        if (importanceNote) lines.push(importanceNote);
        lines.push(t);
        lines.push('');
      }
    } else {
      let renderedAtomic = false;
      if (importanceNote || ariaHiddenNote || stepNote) {
        const ot = getOwnText(el);
        if (ot && ot.length >= config.minAriaHiddenTextLength) {
          lines.push('');
          if (ariaHiddenNote) lines.push(ariaHiddenNote);
          if (stepNote) lines.push(stepNote);
          if (importanceNote) lines.push(importanceNote);
          lines.push(ot);
          lines.push('');
          if (el.getAttribute('aria-hidden') === 'true' || isStepNumberLike(ot)) {
            renderedAtomic = true;
          }
        }
      }
      if (!renderedAtomic) {
        for (const c of kids()) lines.push(...renderNode(ctx, c, depth, opts));
      }
    }
  }

  // A shadow root is not appended after the host any more: every walk above reads the flat tree (P2A-088).
  if (opts.includeRegionMarkers) {
    if (tag === 'NAV') lines.push('', '<!-- AI: NAVIGATION END -->', '');
    if (tag === 'MAIN') lines.push('', '<!-- AI: MAIN CONTENT END -->', '');
    if (tag === 'HEADER') lines.push('', '<!-- AI: HEADER END -->', '');
    if (tag === 'FOOTER') lines.push('', '<!-- AI: FOOTER END -->', '');
  }
  return lines;
};
