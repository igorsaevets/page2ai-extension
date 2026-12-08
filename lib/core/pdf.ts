// P2A-098 (extension 1.7.12): a PDF's text layer as the same Markdown @page2ai/core 0.5.1 writes, so an agent reads
// one text from every Page2AI surface. Ported from page2ai-core src/node/pdf.ts (escapePdfLine, pageMarker, pageBlock,
// pickTitle, the body and frontmatter of pdfToMarkdown) and src/node/pdf-detect.ts (pdfHeaderOffset); keep the two in
// step. What differs, on purpose: `extractor` names the extension and its version; a capped read names the
// extension's caps instead of core's `pdfPages` option (the popup has no page range); the reader's refusals carry
// core's codes. Pure functions only: the page loop that feeds them is lib/pdf-read.ts.

import { yamlString as yq } from './yaml-scalar';

export const PDF_READER = 'unpdf';
export const PDF_READER_VERSION = '3.0.0';
/** core's defaults (pdf.ts, pdf-detect.ts). */
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_PDF_PAGES = 500;
export const MAX_PDF_CHARS = 2_000_000;
export const PDF_TIMEOUT_MS = 20_000;
export const PDF_SNIFF_BYTES = 1024;

export type PdfCode =
  | 'pdf-not-pdf'
  | 'pdf-too-large'
  | 'pdf-fetch'
  | 'pdf-encrypted'
  | 'pdf-broken'
  | 'pdf-no-text'
  | 'pdf-timeout';

/** A PDF the extension does not turn into Markdown, with core's code for the reason. */
export class PdfRefusal extends Error {
  readonly code: PdfCode;
  constructor(message: string, code: PdfCode) {
    super(message);
    this.name = 'PdfRefusal';
    this.code = code;
  }
}

export interface PdfPage {
  n: number;
  label?: string;
  text: string;
  error?: string;
}

/** What the page loop read: the shape core's reader thread posts back. */
export interface PdfRead {
  total: number;
  pages: PdfPage[];
  stop: { kind: 'pages' | 'chars' | 'time'; next: number } | null;
  title: string;
  pdfjs: string;
}

const num = (n: number): string => n.toLocaleString('en-US');
const span = (first: number, last: number): string => (first === last ? `${first}` : `${first}-${last}`);

const HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** The offset of `%PDF-` inside the first PDF_SNIFF_BYTES bytes, or -1 (core: pdf-detect.ts). */
export const pdfHeaderOffset = (bytes: Uint8Array): number => {
  const end = Math.min(bytes.length, PDF_SNIFF_BYTES) - HEADER.length;
  for (let i = 0; i <= end; i++) {
    let j = 0;
    while (j < HEADER.length && bytes[i + j] === HEADER[j]) j++;
    if (j === HEADER.length) return i;
  }
  return -1;
};

// Control characters other than tab and line feed (pdf.js passes some through from broken fonts) are dropped.
const cleanText = (s: string): string => s.replace(/\p{Cc}/gu, (c) => (c === '\n' || c === '\t' ? c : ''));

// What a Markdown reader takes as structure at the start of a line (core's comment holds the list); a backslash
// before the first character keeps it text.
const STRUCTURE_START = /^(?:#|<|>|\[|\||`{3}|~{3})/;
const WHOLE_LINE_STRUCTURE = /^(?:=+|-+|([-*_])(?:[ \t]*\1){2,})[ \t]*$/;

/** One line of PDF text as Markdown text: trimmed, and escaped where it would start Markdown structure. */
export const escapePdfLine = (raw: string): string => {
  const line = raw.trim();
  if (line === '') return '';
  return STRUCTURE_START.test(line) || WHOLE_LINE_STRUCTURE.test(line) ? '\\' + line : line;
};

const pageMarker = (page: PdfPage): string => {
  const label = (page.label ?? '').replace(/[^\p{L}\p{N} ._/-]/gu, '').trim().slice(0, 24);
  return `<!-- page ${page.n}${label && label !== String(page.n) ? ` (printed ${label})` : ''} -->`;
};

const NO_TEXT_LINE = '[no text on this page: it may be a scan or a picture]';

const pageBlock = (page: PdfPage): { text: string; hasText: boolean } => {
  const out = [pageMarker(page)];
  if (page.error !== undefined) {
    out.push(`[page ${page.n} could not be read: ${page.error.replace(/\s+/g, ' ').slice(0, 150)}]`);
    return { text: out.join('\n'), hasText: false };
  }
  const kept: string[] = [];
  for (const line of cleanText(page.text).split(/\r\n?|\n/)) {
    const l = escapePdfLine(line);
    if (l === '' && (kept.length === 0 || kept[kept.length - 1] === '')) continue;
    kept.push(l);
  }
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop();
  if (kept.length === 0) out.push(NO_TEXT_LINE);
  // No argument spread: a page can hold more lines than a call has room for arguments.
  else for (const l of kept) out.push(l);
  return { text: out.join('\n'), hasText: kept.length > 0 };
};

// A PDF title is skipped when it names nothing: empty, «Untitled», or Office's «Microsoft Word - file.docx».
const EMPTY_TITLE = /^(?:untitled\b|microsoft (?:word|powerpoint|excel|office word) - )/i;
export const pickTitle = (pdfTitle: string, fallback: string): string => {
  const t = cleanText(pdfTitle).replace(/\s+/g, ' ').trim();
  return t !== '' && !EMPTY_TITLE.test(t) ? t.slice(0, 300) : fallback;
};

/** The title for a PDF that names none: the address's last path segment, decoded, or its host (core: index.ts). */
export const fallbackTitleOf = (url: string): string => {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() ?? '';
    let name = last;
    try {
      name = decodeURIComponent(last);
    } catch {
      // a malformed escape: the raw segment
    }
    return name || u.hostname;
  } catch {
    return '';
  }
};

export interface PdfMarkdownOptions {
  /** The address the PDF came from (the frontmatter's `source`). */
  url: string;
  includeFrontmatter: boolean;
  /** `extractor` and `extractor_version` in the frontmatter. */
  extractor: string;
  extractorVersion: string;
  maxChars?: number;
  maxPages?: number;
  capturedAt?: string;
}

export interface PdfMarkdown {
  markdown: string;
  title: string;
  pages: number;
  pagesRead: string;
}

/** The read pages as core's Markdown (pdf.ts pdfToMarkdown after the reader), or a PdfRefusal. */
export const pdfMarkdown = (done: PdfRead, o: PdfMarkdownOptions): PdfMarkdown => {
  const maxChars = o.maxChars ?? MAX_PDF_CHARS;
  const maxPages = o.maxPages ?? MAX_PDF_PAGES;
  const { total, pages } = done;
  const blocks: string[] = [];
  let length = 0;
  let withText = 0;
  let withoutText = 0;
  const failed: number[] = [];
  let next: number | undefined;
  let cap: string | undefined;
  for (const page of pages) {
    const block = pageBlock(page);
    const added = (blocks.length > 0 ? 2 : 0) + block.text.length;
    if (length + added > maxChars) {
      if (blocks.length === 0) {
        // One page longer than the whole cap: it is cut, and the reading goes on from the next page.
        blocks.push(block.text.slice(0, maxChars));
        length = blocks[0]!.length;
        if (block.hasText) withText++;
        next = page.n + 1;
      } else {
        next = page.n;
      }
      cap = `the extension's ${num(maxChars)}-character cap`;
      break;
    }
    blocks.push(block.text);
    length += added;
    if (page.error !== undefined) failed.push(page.n);
    else if (block.hasText) withText++;
    else withoutText++;
  }
  if (next === undefined && done.stop) {
    next = done.stop.next;
    cap = done.stop.kind === 'pages'
      ? `the extension's ${num(maxPages)}-page cap`
      : done.stop.kind === 'time'
        ? `the extension's ${num(PDF_TIMEOUT_MS / 1000)}-second reading time`
        : `the extension's ${num(maxChars)}-character cap`;
  }
  const readCount = blocks.length;
  const lastRead = readCount;

  if (withText === 0) {
    if (failed.length === readCount) {
      throw new PdfRefusal(`pdf.js could not read any page of the PDF (${num(total)} pages)`, 'pdf-broken');
    }
    const scope = lastRead === total ? 'none of them holds' : `pages ${span(1, lastRead)} hold no`;
    throw new PdfRefusal(
      `the PDF has ${num(total)} page${total === 1 ? '' : 's'} and ${scope} text: it is a scan or pictures, and Page2AI ` +
        'reads the text layer only (no OCR)',
      'pdf-no-text',
    );
  }

  const truncated = next !== undefined && next <= total && cap !== undefined
    ? { next: span(next, total), reason: `${cap}; pages ${span(next, total)} not read` }
    : undefined;
  if (truncated) {
    const one = next! === total;
    blocks.push(
      `[${one ? 'page' : 'pages'} ${truncated.next} of ${num(total)} not read: ${cap}; Page2AI's MCP server reads ` +
        `${one ? 'it' : 'them'} with pages "${truncated.next}"]`,
    );
  }
  const body = blocks.join('\n\n') + '\n';
  const title = pickTitle(done.title, fallbackTitleOf(o.url));
  const readerText = `${PDF_READER} ${PDF_READER_VERSION} (pdf.js ${done.pdfjs || 'unknown'})`;
  const pagesRead = span(1, lastRead);
  const frontmatter = [
    '---',
    `title: ${yq(title)}`,
    `source: ${yq(o.url)}`,
    `captured_at: ${yq(o.capturedAt ?? new Date().toISOString())}`,
    `extractor: ${yq(o.extractor)}`,
    `extractor_version: ${yq(o.extractorVersion)}`,
    `extractor_source: ${yq('pdf')}`,
    `pdf_reader: ${yq(readerText)}`,
    `pdf_pages: ${total}`,
    `pdf_pages_read: ${yq(pagesRead)}`,
    ...(withoutText > 0 ? [`pdf_pages_without_text: ${withoutText}`] : []),
    ...(failed.length > 0 ? [`pdf_pages_failed: ${yq(failed.join(', '))}`] : []),
    ...(truncated ? ['truncated: true', `truncated_reason: ${yq(truncated.reason)}`] : []),
    '---',
    '',
  ].join('\n');
  return {
    markdown: o.includeFrontmatter ? frontmatter + body : body,
    title,
    pages: total,
    pagesRead,
  };
};
