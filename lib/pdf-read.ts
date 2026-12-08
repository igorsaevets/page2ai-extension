// P2A-098 (extension 1.7.12): reads the PDF a tab shows, inside that tab. Chrome's PDF viewer is not scriptable, but
// the tab's top document is (measured T378 on Chrome 158: document.contentType is application/pdf and its URL is the
// PDF's), so the injected script fetches its own address: the same origin and cookies as the viewer's request, and
// most often the viewer's cached copy. The bytes go to the pdf.js build inside unpdf 3.0.0 with the options
// @page2ai/core 0.5.1 pins (src/node/pdf-worker.mjs), and the pages are read one at a time like core's reader thread.
// Nothing leaves the browser. Limits are core's: 32 MiB, 500 pages, 2,000,000 characters, 20 s.

import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import {
  MAX_PDF_BYTES,
  MAX_PDF_CHARS,
  MAX_PDF_PAGES,
  PDF_TIMEOUT_MS,
  PdfRefusal,
  pdfHeaderOffset,
  type PdfPage,
  type PdfRead,
} from './core/pdf';

const MiB = 1024 * 1024;

const messageOf = (e: unknown): string =>
  String(e && typeof e === 'object' && 'message' in e ? (e as { message: unknown }).message : e).slice(0, 300);

/** The PDF bytes of the document this script runs in: refetched from its own address, at most MAX_PDF_BYTES. */
export const fetchOwnPdf = async (url: string): Promise<Uint8Array> => {
  if (!/^https?:/i.test(url)) {
    throw new PdfRefusal(`a PDF at a ${url.split(':')[0]}: address cannot be read again from the page; open it from a web address`, 'pdf-fetch');
  }
  let resp: Response;
  try {
    // force-cache: the copy the viewer just loaded, when the cache kept it; the network otherwise.
    resp = await fetch(url, { cache: 'force-cache', credentials: 'include' });
  } catch (e) {
    throw new PdfRefusal(`the PDF could not be loaded again from its address: ${messageOf(e)}`, 'pdf-fetch');
  }
  if (!resp.ok) {
    void resp.body?.cancel().catch(() => undefined);
    throw new PdfRefusal(`loaded again, the PDF's address answered HTTP ${resp.status}`, 'pdf-fetch');
  }
  const declared = Number(resp.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_PDF_BYTES) {
    void resp.body?.cancel().catch(() => undefined);
    throw new PdfRefusal(`the PDF is ${(declared / MiB).toFixed(1)} MiB; Page2AI reads PDFs up to ${MAX_PDF_BYTES / MiB} MiB`, 'pdf-too-large');
  }
  const reader = resp.body?.getReader();
  if (!reader) throw new PdfRefusal('the PDF answer had no body', 'pdf-fetch');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PDF_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw new PdfRefusal(`the PDF is over ${MAX_PDF_BYTES / MiB} MiB; Page2AI reads PDFs up to ${MAX_PDF_BYTES / MiB} MiB`, 'pdf-too-large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  if (pdfHeaderOffset(bytes) < 0) {
    throw new PdfRefusal('loaded again, the address no longer serves a PDF (no %PDF- header in its first 1,024 bytes)', 'pdf-not-pdf');
  }
  return bytes;
};

const kindOf = (e: unknown): 'password' | 'invalid' | 'other' => {
  const name = e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '';
  if (name === 'PasswordException') return 'password';
  if (name === 'InvalidPDFException' || name === 'FormatError' || name === 'MissingPDFException') return 'invalid';
  return 'other';
};

/** The text of every page, one page at a time, as core's reader thread reads it; stops at the caps or the deadline. */
export const readPdfPages = async (
  bytes: Uint8Array,
  progress: (message: string) => void,
  deadline = Date.now() + PDF_TIMEOUT_MS,
): Promise<PdfRead> => {
  const pdfjs = await getResolvedPDFJS();
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(bytes, {
      // core's pinned options: no system fonts, no wasm, no font faces, no CMap, font or wasm folder.
      useSystemFonts: false,
      useWasm: false,
      disableFontFace: true,
      verbosity: 0,
      cMapUrl: undefined,
      standardFontDataUrl: undefined,
      wasmUrl: undefined,
    });
  } catch (e) {
    const kind = kindOf(e);
    if (kind === 'password') {
      throw new PdfRefusal('the PDF is encrypted with a user password (a viewer asks for it before it shows anything); Page2AI does not take passwords', 'pdf-encrypted');
    }
    throw new PdfRefusal(kind === 'invalid' ? `pdf.js could not open the PDF: ${messageOf(e)}` : `the PDF reader failed: ${messageOf(e)}`, 'pdf-broken');
  }
  try {
    const total = doc.numPages;
    progress(`PDF: ${total} page${total === 1 ? '' : 's'}`);
    let labels: (string | null)[] | null = null;
    try { labels = await doc.getPageLabels(); } catch { /* no labels: the numbers stand alone */ }
    let title = '';
    try {
      const meta = await doc.getMetadata();
      const t = (meta?.info as Record<string, unknown> | undefined)?.Title;
      if (typeof t === 'string') title = t;
    } catch { /* no title: the caller names the file */ }

    const pages: PdfPage[] = [];
    let stop: PdfRead['stop'] = null;
    let raw = 0;
    const maxRawChars = MAX_PDF_CHARS * 2 + 65536;
    for (let n = 1; n <= total; n++) {
      if (pages.length >= MAX_PDF_PAGES) { stop = { kind: 'pages', next: n }; break; }
      if (raw > maxRawChars) { stop = { kind: 'chars', next: n }; break; }
      if (Date.now() > deadline) {
        if (pages.length === 0) throw new PdfRefusal(`the PDF took longer than ${PDF_TIMEOUT_MS / 1000} s to open`, 'pdf-timeout');
        stop = { kind: 'time', next: n };
        break;
      }
      const label = labels && typeof labels[n - 1] === 'string' ? (labels[n - 1] as string) : undefined;
      let page: Awaited<ReturnType<typeof doc.getPage>> | undefined;
      try {
        page = await doc.getPage(n);
        const content = await page.getTextContent();
        let text = '';
        for (const item of content.items) {
          if ('str' in item && item.str != null) text += item.str + (item.hasEOL ? '\n' : '');
        }
        pages.push({ n, label, text });
        raw += text.length;
      } catch (e) {
        pages.push({ n, label, text: '', error: messageOf(e) });
      } finally {
        try { page?.cleanup(); } catch { /* released with the document below */ }
      }
      if (n % 50 === 0 && n < total) progress(`PDF: read ${n} of ${total} pages`);
    }
    return { total, pages, stop, title, pdfjs: String((pdfjs as { version?: unknown }).version ?? '') };
  } finally {
    await doc.loadingTask.destroy().catch(() => undefined);
  }
};
