// BL-134 (T419): pure helpers for the preferred-language tab mode.
// Kept dependency-free so scripts/tab-preferred.test.mjs can import them in
// plain Node without pulling the DOM-dependent tab-handler.
//
// Mintlify CodeGroup and Docusaurus Tabs put the language name on the tab
// BUTTON ("Python"), not on the rendered code's class ("language-python").
// When we want to honour a caller-chosen language, we compare the button
// label against a candidate list; when we stamp a captured fence with its
// language, we read it from the same button label.

// Canonical aliases: many frameworks write "C#" on the button but agents
// index on "csharp"; "Node.js" on the button vs "nodejs" in the list. The
// normalizer covers both sides, so the caller can pass either form.
const LANGUAGE_ALIASES: Record<string, string> = {
  'c#': 'csharp',
  'cs': 'csharp',
  'csharp': 'csharp',
  'c++': 'cpp',
  'cpp': 'cpp',
  'cxx': 'cpp',
  'node.js': 'nodejs',
  'nodejs': 'nodejs',
  'node': 'nodejs',
  'js': 'javascript',
  'javascript': 'javascript',
  'ts': 'typescript',
  'typescript': 'typescript',
  'curl': 'curl',
  'cli': 'cli',
  'py': 'python',
  'python': 'python',
  'python3': 'python',
  'rb': 'ruby',
  'ruby': 'ruby',
  'go': 'go',
  'golang': 'go',
  'rs': 'rust',
  'rust': 'rust',
  'java': 'java',
  'kt': 'kotlin',
  'kotlin': 'kotlin',
  'php': 'php',
  'swift': 'swift',
};

// Strip punctuation, spaces and case; apply the alias table.
export const normalizeLanguageLabel = (raw: string): string => {
  const lowered = (raw || '').toLowerCase().trim();
  // Keep letters, digits, #, + and . so "c#", "c++", "node.js" survive the
  // first pass; the alias table then folds them to canonical keys.
  const cleaned = lowered.replace(/[^a-z0-9#+.]+/g, '');
  return LANGUAGE_ALIASES[cleaned] || cleaned;
};

// P2A-150: Mintlify/Docusaurus put the language on the tab BUTTON, not on the
// inner `<code class="language-...">`. captureCurrentTabPanel renders the
// fence without an info string because html-to-md finds none. Stamp the
// button's normalized language onto every BARE OPENING fence; closing fences
// and opening fences that already carry a language are left alone.
export const stampFenceLanguageIfBlank = (text: string, buttonLabel: string): string => {
  const lang = normalizeLanguageLabel(buttonLabel);
  if (!lang) return text;
  const lines = text.split('\n');
  let inside = false;
  let delim: '`' | '~' | null = null;
  // Match either a backtick fence (```+) or a tilde fence (~~~+) at the start
  // of a line. The extension's chooseCodeFence switches to ~~~ when a captured
  // sample already contains ```, so we MUST track the delim type: otherwise we
  // could stamp a language onto a literal ``` line that lives INSIDE a ~~~
  // sample and rewrite the sample's content (Copilot flagged this 2027-01-01).
  const FENCE_RE = /^(```+|~~~+)([ \t]*)(.*)$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmedEnd = line.replace(/\s+$/, '');
    const m = trimmedEnd.match(FENCE_RE);
    if (!m) continue;
    const thisDelim: '`' | '~' = m[1]!.charAt(0) === '~' ? '~' : '`';
    const afterDelim = m[3] ?? '';
    if (!inside) {
      // Opening fence. Stamp only if it uses backticks AND carries no info.
      if (thisDelim === '`' && afterDelim.trim() === '') {
        const trailing = line.slice(trimmedEnd.length);
        lines[i] = m[1] + lang + trailing;
      }
      inside = true;
      delim = thisDelim;
    } else if (thisDelim === delim) {
      // Closing fence (same delim type). Leave as-is.
      inside = false;
      delim = null;
    }
    // A fence of the OTHER delim type inside a block is just content to the
    // outer parser; do nothing.
  }
  return lines.join('\n');
};

// Footer line appended to the active panel of a group when at least one other
// tab was deliberately skipped (tabsMode === 'preferred' or 'active').
// Readers see a machine-readable hint and do NOT have to guess what other
// languages were available or how to re-ask for them.
export const buildPreferredFooterLine = (activeLabel: string, skipped: string[]): string =>
  `<!-- AI: showing tab "${activeLabel}"; ${skipped.length} other tab(s) on this group: ${skipped.join(', ')}. ` +
  `Call page_to_markdown again with tabs_preferred_languages=["<name>"] to switch, ` +
  `tabs_include=["<name>"] to also pull one, or tabs_mode="all" for every tab. -->`;
