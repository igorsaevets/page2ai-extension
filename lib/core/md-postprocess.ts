// Markdown post-processing: pure string transforms over the composed document.
// Ported from Rev-032v2 prototype (Sections 10-11 + aggressive cleanup pass).

import type { ProgressCallback, ResolvedConfig } from '../types';

export interface FenceTracker {
  readonly inFence: boolean;
  check(trimmedLine: string): boolean;
}

// A code fence line as CommonMark 0.31.2 (4.5) reads it, also when the renderer writes it behind container prefixes: a
// list item that opens with a code block puts the fence on the marker line (`1. ````, `- ````), a quote writes `> `
// before every line, and they nest (`> 1. ````, `   - ````) (P2A-101). Until 1.7.4 only a fence at the start of the
// trimmed line counted, so quoted code was cleaned as prose (indentation collapsed, blank lines joined into `> >`), and
// the closing fence of a block opened on a marker line was taken for an opening one: every later code block of the page
// was cleaned as prose and the prose between them skipped as code. Each space has one place in the pattern (a marker
// takes none, it only looks ahead), so a line of many prefixes is read in linear time (ledger E-1130; the same pattern
// as `FENCE_LINE_RE` of @page2ai/core 0.4.28). Group 1 is the fence run, group 2 what follows it.
const FENCE_LINE_RE = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*(`{3,}|~{3,})(.*)$/;

export const createFenceTracker = (): FenceTracker => {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  return {
    get inFence() {
      return inFence;
    },
    check(trimmedLine: string) {
      const m = FENCE_LINE_RE.exec(trimmedLine);
      if (!m) return false;
      const g = m[1]!;
      const c = g[0]!;
      const l = g.length;
      if (!inFence) {
        // A backtick fence's info string holds no backtick: a line that opens with a code span is prose.
        if (c === '`' && m[2]!.includes('`')) return false;
        inFence = true;
        fenceChar = c;
        fenceLen = l;
      } else if (c === fenceChar && l >= fenceLen && !m[2]!.trim()) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      return true;
    },
  };
};

// The part of a line that places it in the document: its indentation and the quote markers with the spaces after them
// (`   `, `> `, `>    `). A CommonMark reader takes nesting from it: a list under `1. ` needs three spaces and one under
// `- ` two (0.31.2, 5.2), and a list inside a quote keeps its spaces after the `>`. The cleanup passes keep it as the
// renderer wrote it and collapse spaces only in the rest of the line (P2A-026: until 1.7.13 the link dedupe turned every
// indentation into one space and the normalizer did the same after a `>`, so no nested list nested and a paragraph or a
// table after a block in a list item fell out of the item). Each space has one place in the pattern (E-1130).
const LINE_LEAD_RE = /^\s*(?:>\s*)*/;
export const splitLineLead = (line: string): [string, string] => {
  const lead = LINE_LEAD_RE.exec(line)![0];
  return [lead, line.slice(lead.length)];
};

// Where a line the chain writes after `line` goes so that it stays in the same container: the lead, and for a list
// item's line the item's content column (`   - a` -> five spaces), so a comment does not end the item or its list.
const ITEM_MARKER_RE = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
export const continuationPrefix = (line: string): string => {
  const [lead, body] = splitLineLead(line);
  const m = ITEM_MARKER_RE.exec(body);
  return lead + (m ? ' '.repeat(m[0].length + 1) : '');
};

// Preserves leading whitespace on non-blank lines; collapses only internal runs.
export const normalizeMarkdownPreserveCode = (text: string | null | undefined): string => {
  const lines = String(text || '').replace(/\u00a0/g, ' ').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  let blankCount = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (fence.check(trimmed)) {
      out.push(line.trimEnd());
      blankCount = 0;
      continue;
    }
    // A code line is the page's text as Chrome copies it: trailing spaces and tabs and a line made of spaces stay (a
    // unified diff marks an unchanged empty line with one space, P2A-101; @page2ai/core keeps them too).
    if (fence.inFence) {
      out.push(line);
      continue;
    }

    if (trimmed === '') {
      blankCount += 1;
      if (blankCount <= 2) out.push('');
      continue;
    }
    blankCount = 0;

    const [lead, body] = splitLineLead(line);
    const rest = body.replace(/[ \t]+/g, ' ').trimEnd();
    out.push(rest ? lead + rest : lead.trimEnd());
  }
  return out.join('\n').replace(/^\n+|\n+$/g, '');
};

export const dedupeConsecutiveDuplicateLines = (
  text: string,
  config: Pick<ResolvedConfig, 'dedupeConsecutiveDuplicates' | 'minConsecutiveDuplicatesToCollapse'>,
): string => {
  if (!config.dedupeConsecutiveDuplicates) return text;
  const threshold = Math.max(2, config.minConsecutiveDuplicatesToCollapse);
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (fence.check(trimmed)) {
      out.push(line);
      i++;
      continue;
    }
    if (fence.inFence) {
      out.push(line);
      i++;
      continue;
    }
    if (trimmed.length > 0) {
      let j = i + 1;
      while (j < lines.length && lines[j]!.trim() === trimmed) j++;
      if (j - i >= threshold) {
        out.push(line);
        out.push(`${continuationPrefix(line)}<!-- AI: collapsed ${j - i - 1} consecutive duplicate line(s) -->`);
        i = j;
        continue;
      }
    }
    out.push(line);
    i++;
  }
  return out.join('\n');
};

// Protects YAML frontmatter from collapsing.
export const collapseShortAdjacentLines = (
  text: string,
  config: Pick<ResolvedConfig, 'collapseShortAdjacentLines' | 'shortLineCollapseMaxChars'>,
): string => {
  if (!config.collapseShortAdjacentLines) return text;
  const maxLen = config.shortLineCollapseMaxChars;
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  let buffer: string[] = [];
  let inFrontmatter = false;
  let seenFirstDashes = false;

  // A quote line is structural, a bare `>` too: the renderer writes `> ` for a blank line in a quote, and joining two
  // of them made `> >`, an empty quote nested between two paragraphs (P2A-101). Text that only starts with `>`
  // (`>10 PiB`) is joined as before.
  const isStructural = (l: string): boolean => {
    const t = l.trimStart();
    return /^#{1,6}\s/.test(t) || /^[-*+]\s/.test(t) || /^\d+\.\s/.test(t) ||
      /^>(?:\s|$)/.test(t) || /^\|/.test(t) || /^!\[/.test(t) || /^\[/.test(t) ||
      /^<!--/.test(t) || /^<\w/.test(t) || /^[*_]{2}/.test(t) || /^---/.test(t) || /^===/.test(t);
  };
  const flush = () => {
    if (buffer.length === 0) return;
    if (buffer.length === 1) {
      out.push(buffer[0]!);
      buffer = [];
      return;
    }
    // If every buffered line starts with an uppercase letter, digit, or emoji —
    // these are separate items (security features, stats, etc.), not fragments
    // of a broken sentence. Don't collapse them.
    const allStartWithUpper = buffer.every((s) => /^[\p{Lu}\d\p{Emoji}]/u.test(s.trim()));
    if (allStartWithUpper) {
      buffer.forEach((s) => out.push(s));
    } else {
      // The joined line keeps the first line's indentation, so text in a list item stays in it.
      out.push(buffer[0]!.match(/^\s*/)![0] + buffer.map((s) => s.trim()).join(' '));
    }
    buffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === '---') {
      flush();
      out.push(line);
      if (!seenFirstDashes && i <= 1) {
        inFrontmatter = true;
        seenFirstDashes = true;
      } else if (inFrontmatter) {
        inFrontmatter = false;
      }
      continue;
    }
    if (inFrontmatter) {
      flush();
      out.push(line);
      continue;
    }

    if (fence.check(trimmed)) {
      flush();
      out.push(line);
      continue;
    }
    if (fence.inFence) {
      flush();
      out.push(line);
      continue;
    }
    if (trimmed === '') {
      flush();
      out.push(line);
      continue;
    }
    if (isStructural(line)) {
      flush();
      out.push(line);
      continue;
    }
    if (trimmed.length < maxLen) {
      buffer.push(line);
      continue;
    }
    flush();
    out.push(line);
  }
  flush();
  return out.join('\n');
};

// Punctuation cleanup. The renderer joins inline parts with a space, so `<b>Note</b>:` and
// `<a href>docs</a>.` come out as "**Note** :" and "[docs](url) .". That space is removed only
// where the mark ends a word: before whitespace, the end of the line, a closing `**` or `]`.
// A mark that starts a token keeps its space ("the .md twin", "./run.sh", "..."), and neither
// the line's block markers nor inline code are touched (P2A-016: `- .gitignore` became
// `-.gitignore`, `## .NET` stopped being a heading, `ls .` became `ls.`).
const MD_BLOCK_PREFIX_RE = /^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)]|\[[ xX]\]|#{1,6})[ \t]+)*/;
const MD_CODE_SPAN_RE = /(?<![\\`])(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g;
const SPACE_BEFORE_END_MARK_RE = /(?<=\S)[ \t]+(?=[.,!?;:](?:\s|$|\*\*|\]))/g;

const cleanupLinePunctuation = (line: string): string => {
  SPACE_BEFORE_END_MARK_RE.lastIndex = 0;
  if (!SPACE_BEFORE_END_MARK_RE.test(line)) return line;
  const start = line.match(MD_BLOCK_PREFIX_RE)?.[0].length ?? 0;
  const code: Array<[number, number]> = [];
  if (line.includes('`')) {
    for (const m of line.matchAll(MD_CODE_SPAN_RE)) {
      const at = m.index ?? 0;
      code.push([at, at + m[0].length]);
    }
  }
  return line.replace(SPACE_BEFORE_END_MARK_RE, (ws: string, at: number) =>
    at < start || code.some(([a, b]) => at > a && at < b) ? ws : '',
  );
};

export const cleanupPunctuation = (
  text: string,
  config: Pick<ResolvedConfig, 'cleanupPunctuation'>,
): string => {
  if (!config.cleanupPunctuation) return text;
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  let inFrontmatter = false;
  let seenFirstDashes = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === '---') {
      if (!seenFirstDashes && i <= 1) {
        inFrontmatter = true;
        seenFirstDashes = true;
      } else if (inFrontmatter) {
        inFrontmatter = false;
      }
      out.push(line);
      continue;
    }
    if (inFrontmatter) {
      out.push(line);
      continue;
    }
    if (fence.check(trimmed)) {
      out.push(line);
      continue;
    }
    if (fence.inFence) {
      out.push(line);
      continue;
    }
    if (trimmed.startsWith('|')) {
      out.push(line);
      continue;
    }

    out.push(cleanupLinePunctuation(line));
  }
  return out.join('\n');
};

// Dedupe adjacent identical markdown links.
export const dedupeAdjacentLinks = (
  text: string,
  config: Pick<ResolvedConfig, 'dedupeAdjacentLinks'>,
): string => {
  if (!config.dedupeAdjacentLinks) return text;
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  const linkRe = /\[([^\]]*)\]\(([^)]+)\)/g;

  const extractLinkSigs = (line: string): string[] => {
    const sigs: string[] = [];
    let m: RegExpExecArray | null;
    linkRe.lastIndex = 0;
    while ((m = linkRe.exec(line)) !== null) sigs.push(m[1]! + '|' + m[2]!);
    return sigs;
  };

  let prevSigs: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (fence.check(trimmed)) {
      out.push(line);
      prevSigs = [];
      continue;
    }
    if (fence.inFence) {
      out.push(line);
      continue;
    }

    if (trimmed === '') {
      out.push(line);
      prevSigs = [];
      continue;
    }

    // A table row is data: two rows that link to the same place are two rows, and two cells with the same link are two
    // cells. Until 1.7.15 a <table> cell was plain text and never reached this pass; with its links kept (P2A-137) the
    // second of two rows that link to one anchor was dropped whole (Cloudflare's Workers limits lost «Individual Static
    // Asset file size»). The rows of a table built from <div>s (P2A-123) were dropped the same way since 1.7.7.
    if (splitLineLead(line)[1].startsWith('|')) {
      out.push(line);
      prevSigs = [];
      continue;
    }

    const curSigs = extractLinkSigs(trimmed);
    if (
      curSigs.length > 0 &&
      curSigs.length === prevSigs.length &&
      curSigs.every((s, idx) => s === prevSigs[idx])
    ) {
      continue;
    }

    // Also handle inline duplicates: [A](url) [A](url) on same line.
    const seen = new Set<string>();
    const [lead, body] = splitLineLead(
      line.replace(/\[([^\]]*)\]\(([^)]+)\)/g, (match, label: string, url: string) => {
        const sig = label + '|' + url;
        if (seen.has(sig)) return '';
        seen.add(sig);
        return match;
      }),
    );
    const rest = body.replace(/\s{2,}/g, ' ').trimEnd();
    const cleaned = rest ? lead + rest : lead.trimEnd();

    out.push(cleaned);
    prevSigs = extractLinkSigs(cleaned.trim());
  }
  return out.join('\n');
};

// Suppress repeated images (same src, generic alt, threshold+ times).
export const suppressRepeatedImages = (
  text: string,
  config: Pick<ResolvedConfig, 'suppressRepeatedImages' | 'suppressRepeatedImageThreshold'>,
): string => {
  if (!config.suppressRepeatedImages) return text;
  const threshold = config.suppressRepeatedImageThreshold;
  const lines = String(text || '').split('\n');
  const imgRe = /^(\s*)!\[([^\]]*)\]\(([^)]+)\)\s*$/;

  const srcCounts = new Map<string, number>();
  for (const line of lines) {
    const m = line.match(imgRe);
    if (m) {
      const alt = m[2]!;
      const src = m[3]!;
      const isGeneric = !alt || alt === 'image' || alt === 'Image link';
      if (isGeneric) srcCounts.set(src, (srcCounts.get(src) || 0) + 1);
    }
  }

  const srcSeen = new Map<string, number>();
  const out: string[] = [];
  for (const line of lines) {
    const m = line.match(imgRe);
    if (m) {
      const alt = m[2]!;
      const src = m[3]!;
      const isGeneric = !alt || alt === 'image' || alt === 'Image link';
      if (isGeneric && (srcCounts.get(src) || 0) >= threshold) {
        const seen = srcSeen.get(src) || 0;
        srcSeen.set(src, seen + 1);
        if (seen === 0) {
          out.push(line);
          out.push(
            `${m[1]}<!-- AI: this decorative image repeats ${srcCounts.get(src)} times; subsequent occurrences suppressed -->`,
          );
        }
        continue;
      }
    }
    out.push(line);
  }
  return out.join('\n');
};

export const compactLinkLabels = (
  text: string,
  config: Pick<ResolvedConfig, 'compactLinkLabels' | 'maxLinkLabelChars'>,
): string => {
  if (!config.compactLinkLabels) return text;
  const max = config.maxLinkLabelChars;
  const fence = createFenceTracker();
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (fence.check(trimmed)) {
      out.push(line);
      continue;
    }
    if (fence.inFence) {
      out.push(line);
      continue;
    }
    out.push(
      line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label: string, url: string) => {
        if (label.length > max) return `[${label.slice(0, max)}…](${url})`;
        return match;
      }),
    );
  }
  return out.join('\n');
};

// Collapse repeated blocks (marquee/carousel loops): a sequence of N lines
// (N>=3) repeating K times (K>=2) consecutively keeps only the first copy.
export const dedupeRepeatedBlocks = (text: string): string => {
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i]!.trim();
    if (fence.check(trimmed)) {
      out.push(lines[i]!);
      i++;
      continue;
    }
    if (fence.inFence) {
      out.push(lines[i]!);
      i++;
      continue;
    }

    let collapsed = false;
    for (let blockSize = 3; blockSize <= 15 && i + blockSize * 2 <= lines.length; blockSize++) {
      const block = lines.slice(i, i + blockSize).map((l) => l.trim()).join('\n');
      if (!block || block.length < 10) continue;

      let repeats = 1;
      let j = i + blockSize;
      while (j + blockSize <= lines.length) {
        const nextBlock = lines.slice(j, j + blockSize).map((l) => l.trim()).join('\n');
        if (nextBlock === block) {
          repeats++;
          j += blockSize;
        } else break;
      }

      if (repeats >= 2) {
        for (let k = i; k < i + blockSize; k++) out.push(lines[k]!);
        out.push(`${continuationPrefix(lines[i]!)}<!-- AI: repeated block (${blockSize} lines × ${repeats} times) collapsed -->`);
        i = j;
        collapsed = true;
        break;
      }
    }

    if (!collapsed) {
      out.push(lines[i]!);
      i++;
    }
  }

  return out.join('\n');
};

// Remove main-flow content that a captured tab panel already carries. The panel is exported under its tab button; when
// the capture could not name the panel's element (a content-delta capture), or the page repeats a panel's code
// elsewhere, the main flow writes it a second time. A run of three or more prose lines that are all lines of one panel
// gives way to a comment. A code block is one unit (P2A-102): it gives way, fences included, only when its lines are
// one of the panels' code blocks (each line trimmed, blank lines aside, in order), else it stays as written, and no
// prose run reaches into it. Until 1.7.5 the pass matched code lines one by one like prose: a block that shared its last
// lines with a panel (a Vercel code group) lost them with its closing fence, a whole duplicate with a blank line in it
// lost its opening fence, and either way a Markdown reader took the rest of the page for code. A panel marker inside
// code is code. The comment keeps the container prefix of the block's opening fence (`1. `, `> `, an indent), so a
// list item or a quote that held the block keeps its place.
const TAB_PANEL_START_RE = /<!-- AI: TAB PANEL START:/;
const TAB_PANEL_END_RE = /<!-- AI: TAB PANEL END:/;
const TAB_PANEL_DEDUP_COMMENT = '<!-- AI: TAB PANEL CONTENT ALREADY EXPORTED ABOVE (deduplicated) -->';

export const dedupeTabPanelDuplicates = (text: string): string => {
  const lines = String(text || '').split('\n');
  const normForDedup = (s: string): string =>
    s.trim().replace(/^#{1,6}\s+/, '').replace(/^[-*+]\s+/, '').replace(/^\d+\.\s+/, '').trim();
  const blockKey = (body: string[]): string =>
    body
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');

  const panelTexts: Array<Set<string>> = [];
  const panelBlocks = new Set<string>();
  let inPanel = false;
  let panelLines: string[] = [];
  let body: string[] | null = null;
  const scan = createFenceTracker();

  for (const line of lines) {
    const wasCode = scan.inFence;
    const isFence = scan.check(line.trim());
    if (!wasCode && !isFence) {
      if (TAB_PANEL_START_RE.test(line)) {
        inPanel = true;
        panelLines = [];
        continue;
      }
      if (TAB_PANEL_END_RE.test(line)) {
        if (panelLines.length) {
          const normalized = panelLines.map((l) => normForDedup(l)).filter(Boolean);
          if (normalized.length >= 1) panelTexts.push(new Set(normalized));
        }
        inPanel = false;
        continue;
      }
    }
    if (!inPanel) continue;
    panelLines.push(line);
    if (!wasCode) {
      if (isFence) body = [];
    } else if (scan.inFence) {
      body?.push(line);
    } else {
      const key = body ? blockKey(body) : '';
      if (key) panelBlocks.add(key);
      body = null;
    }
  }

  if (!panelTexts.length) return text;

  const out: string[] = [];
  inPanel = false;
  let matchBuffer: string[] = [];
  let matchedPanelIdx = -1;
  let block: string[] | null = null;
  const fence = createFenceTracker();

  const flushMatch = () => {
    if (matchBuffer.length >= 3 && matchedPanelIdx >= 0) {
      // In place of the run, where its first line stood (a list item or a quote keeps it).
      out.push(splitLineLead(matchBuffer[0]!)[0] + TAB_PANEL_DEDUP_COMMENT);
    } else {
      matchBuffer.forEach((l) => out.push(l));
    }
    matchBuffer = [];
    matchedPanelIdx = -1;
  };

  const closeBlock = (blk: string[]) => {
    const open = blk[0]!;
    const m = panelBlocks.has(blockKey(blk.slice(1, -1))) ? FENCE_LINE_RE.exec(open) : null;
    if (m) out.push(open.slice(0, open.length - m[1]!.length - m[2]!.length) + TAB_PANEL_DEDUP_COMMENT);
    else blk.forEach((l) => out.push(l));
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const wasCode = fence.inFence;
    const isFence = fence.check(trimmed);
    const code = wasCode || isFence;
    if (!code && TAB_PANEL_START_RE.test(line)) {
      flushMatch();
      inPanel = true;
      out.push(line);
      continue;
    }
    if (!code && TAB_PANEL_END_RE.test(line)) {
      inPanel = false;
      out.push(line);
      continue;
    }
    if (inPanel) {
      out.push(line);
      continue;
    }
    if (code) {
      if (!wasCode) {
        // A main-flow block opens: the prose run before it ends here, and the block is judged whole when it closes.
        flushMatch();
        block = [line];
      } else if (block) {
        block.push(line);
        if (!fence.inFence) {
          closeBlock(block);
          block = null;
        }
      } else {
        out.push(line);
      }
      continue;
    }

    if (!trimmed) {
      flushMatch();
      out.push(line);
      continue;
    }

    const norm = normForDedup(line);
    let found = -1;
    for (let p = 0; p < panelTexts.length; p++) {
      if (panelTexts[p]!.has(norm)) {
        found = p;
        break;
      }
    }

    if (found >= 0) {
      if (matchBuffer.length === 0) matchedPanelIdx = found;
      if (matchedPanelIdx === found) {
        matchBuffer.push(line);
      } else {
        flushMatch();
        matchBuffer.push(line);
        matchedPanelIdx = found;
      }
    } else {
      flushMatch();
      out.push(line);
    }
  }

  flushMatch();
  // A block the page never closes stays as written.
  if (block) block.forEach((l) => out.push(l));
  return out.join('\n');
};

export const aggressiveCleanup = (
  text: string,
  config: Pick<
    ResolvedConfig,
    'aggressiveCleanup' | 'aggressiveCleanupMaxLinkTextLength' | 'aggressiveCleanupHtmlTagPattern'
  >,
  progress?: ProgressCallback,
): string => {
  if (!config.aggressiveCleanup) return text;
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  const fence = createFenceTracker();
  const maxLT = config.aggressiveCleanupMaxLinkTextLength;
  const htmlP = config.aggressiveCleanupHtmlTagPattern;
  let sc = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (fence.check(trimmed)) {
      out.push(line);
      continue;
    }
    if (fence.inFence) {
      out.push(line);
      continue;
    }
    const cleaned = line.replace(
      /(\[)([^\]]*?)(\]\()([^)]+)(\))/g,
      (match, _o: string, lt: string, _m: string, url: string) => {
        if (lt.length > maxLT || htmlP.test(lt)) {
          sc++;
          return `[link](${url})`;
        }
        return match;
      },
    );
    out.push(cleaned);
  }
  if (sc > 0) progress?.('postprocess', `aggressive cleanup stripped ${sc} link(s)`);
  return out.join('\n');
};

// Full post-processing chain in prototype order (Section 41).
export const postProcessMarkdown = (
  text: string,
  config: ResolvedConfig,
  progress?: ProgressCallback,
): string => {
  let md = normalizeMarkdownPreserveCode(text);
  md = dedupeConsecutiveDuplicateLines(md, config);
  md = dedupeRepeatedBlocks(md);
  md = dedupeTabPanelDuplicates(md);
  md = collapseShortAdjacentLines(md, config);
  md = cleanupPunctuation(md, config);
  md = dedupeAdjacentLinks(md, config);
  md = suppressRepeatedImages(md, config);
  md = aggressiveCleanup(md, config, progress);
  md = compactLinkLabels(md, config);
  return md;
};
