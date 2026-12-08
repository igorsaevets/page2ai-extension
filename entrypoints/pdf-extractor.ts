// Unlisted script: builds to /pdf-extractor.js. The popup's worker and the Agent Bridge inject it instead of
// /extractor.js when the tab's document is a PDF (document.contentType application/pdf, the tab Chrome's own viewer
// shows). It reads the PDF from the tab's own address and answers with the same messages as the HTML extractor, so
// the popup and the bridge take its result the same way (P2A-098, extension 1.7.12).

import { MAX_PDF_CHARS, PdfRefusal, pdfMarkdown } from '~/lib/core/pdf';
import { slugify } from '~/lib/core/utils';
import { fetchOwnPdf, readPdfPages } from '~/lib/pdf-read';
import {
  OPTIONS_GLOBAL_KEY,
  RUNNING_GLOBAL_KEY,
  STEP_BUSY,
  STEP_INJECT_ERROR,
  type ProgressMessage,
  type ResultMessage,
  type StagedOptions,
} from '~/lib/messages';
import type { ExtractResult } from '~/lib/types';

export default defineUnlistedScript(async () => {
  const g = globalThis as Record<string, unknown>;

  const send = (msg: ProgressMessage | ResultMessage): void => {
    try {
      void browser.runtime.sendMessage(msg).catch(() => undefined);
    } catch {
      // Extension context invalidated (reload/update): nowhere to report.
    }
  };
  const progress = (step: string, message: string, level: 'info' | 'warn' | 'error' = 'info'): void =>
    send({ type: 'PAGE2AI_PROGRESS', step, message, level });

  if (g[RUNNING_GLOBAL_KEY]) {
    progress(STEP_BUSY, 'Extraction is already running in this tab', 'warn');
    return;
  }
  // Every caller stages the options first; none here means another document than the one the caller checked.
  if (!(OPTIONS_GLOBAL_KEY in g)) {
    progress(STEP_INJECT_ERROR, 'The page changed before the extractor started: run the extraction again', 'error');
    return;
  }
  g[RUNNING_GLOBAL_KEY] = true;
  const { bridgeRun, overrides } = (g[OPTIONS_GLOBAL_KEY] ?? {}) as StagedOptions;
  delete g[OPTIONS_GLOBAL_KEY];

  const url = location.href;
  let result: ExtractResult;
  try {
    progress('pdf', 'reading the PDF this tab shows (its text layer)');
    const bytes = await fetchOwnPdf(url);
    progress('pdf', `${bytes.byteLength.toLocaleString('en-US')} bytes`);
    const read = await readPdfPages(bytes, (m) => progress('pdf', m));
    const md = pdfMarkdown(read, {
      url,
      includeFrontmatter: overrides?.includeFrontmatter !== false,
      extractor: 'page2ai-extension',
      extractorVersion: browser.runtime.getManifest().version,
      maxChars: MAX_PDF_CHARS,
    });
    progress('done', `PDF: pages ${md.pagesRead} of ${md.pages} read`);
    result = {
      status: 'ok',
      markdown: md.markdown,
      filename: `${slugify(md.title) || 'document'}.md`,
      profile: 'docs',
      tabsCaptured: 0,
      dropdownsCaptured: 0,
      pdf: { pages: md.pages, pagesRead: md.pagesRead },
    };
  } catch (e) {
    const refusal = e instanceof PdfRefusal ? e : new PdfRefusal(`the PDF reader failed: ${String(e instanceof Error ? e.message : e).slice(0, 300)}`, 'pdf-broken');
    progress('pdf', `${refusal.code}: ${refusal.message}`, 'error');
    result = {
      status: 'refused',
      markdown: '',
      filename: '',
      profile: 'docs',
      tabsCaptured: 0,
      dropdownsCaptured: 0,
      error: { name: refusal.code, message: refusal.message },
    };
  } finally {
    g[RUNNING_GLOBAL_KEY] = false;
  }
  send({ type: 'PAGE2AI_RESULT', result, ...(bridgeRun ? { bridgeRun } : {}) });
});
