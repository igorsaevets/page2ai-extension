# Changelog

All notable changes to Page2AI are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.8.0] - 2027-01-01

Preferred-language mode for code tabs (BL-134 / T419).

- **Docs pages with a 10-language CodeGroup now return ONE language plus a footer, not ten.** New popup controls
  pick the mode (`Preferred language` / `Active tab only` / `Every tab`) and the default language (Python → … → cURL),
  and the same contract is exposed on the MCP tool as `tabs_mode`, `tabs_preferred_languages` and `tabs_include`.
  Measured on docs.claude.com/Batches in an export Igor captured just before the rework (v1.7.17): 106,184 bytes with
  70 tab panels totalling 46.5% of the body; with the new default the same page comes back at ~58K bytes, and a
  skipped-tabs footer names cURL, CLI, TypeScript, C#, Go, Java, PHP, Ruby, Rust so an agent can re-request
  `tabs_preferred_languages=["c#"]` or `tabs_include=["c#"]` without reading all the other panels first. OS-like
  labels (Windows / macOS / Linux / Response / Request) are never filtered here; only CodeGroup-style language tabs
  are touched. The popup remembers the last chosen mode and language in `chrome.storage.local`.
- **Fenced code in a captured tab panel gets its language from the button label (P2A-150).** Mintlify and Docusaurus
  put `Python` / `C#` / `Node.js` on the tab BUTTON, not on the rendered `<code class="language-…">`, so every
  captured panel's fence used to come out as bare \`\`\`. The handler now normalizes the button's label through the
  same alias table the filter uses (`C#` → `csharp`, `Node.js` → `nodejs`, `cURL` → `curl`, …) and stamps the first
  opening fence. Closing fences and fences that already carry a language are left alone.
- **Agent Bridge protocol forwards the three filter fields (optional).** Old extensions ignore them and fall back to
  their own defaults (which are now `preferred` + `python/typescript/javascript`), so a stale 1.7.x still answers
  when a newer MCP server talks to it.

## [1.7.17] - 2026-12-15

A Cloudflare challenge or block page is no longer read as the page (P2A-114).

### Fixed

- When a site's Cloudflare answered with its block page («Sorry, you have been blocked», with a Ray ID) or its
  challenge page («Just a moment...») instead of the page, the extension converted that page and returned it as `ok`:
  the popup said the page was read, and an AI agent got the wall's text as the page's content. The extractor now
  refuses such a page: its status is `refused`, the Markdown is empty, and the result says which wall it was (`wall`:
  its kind, the HTTP status and the evidence).
- Only a document that came with an HTTP error (400-599, from the navigation entry's `responseStatus`) is checked, so
  a page that loaded normally is never refused. A challenge page is recognised by Cloudflare's challenge script
  (`_cf_chl_opt`, or an `orchestrate` script under `/cdn-cgi/challenge-platform/`), not by its text, which Cloudflare
  translates into the browser's language. The bot-detection script that ordinary pages behind Cloudflare load from
  `/cdn-cgi/challenge-platform/` is not a marker, and neither is a Turnstile widget on an ordinary page. A block page
  is recognised by its Ray ID together with its block sentence or its title, as @page2ai/core recognises it.
- The popup says what happened, a check (press Extract again once the page itself has loaded) or a block, and the
  toolbar badge shows an amber `!` instead of the green tick.
- The Agent Bridge waits out a challenge the browser passes: when the tab shows a challenge, it watches the tab for
  the next document for up to 10 seconds, never past the request's own deadline, and reads that document. A challenge
  the browser has not passed by then, and a block page, answer the agent with `EXTRACTION_FAILED` and the wall's
  sentence; the MCP server then answers by its own fetch, with a note that the browser did not get the page.

### Changed

- `.e2e/e2e-bridge.mjs` takes `E2E_BRIDGE_PORT` (3026-3032) to run beside an MCP client that holds port 3025: the
  test extension is pinned to that port, so it never talks to the other program.

### Measured

- The bot-wall unit test (24 checks on synthetic pages) is new in CI. The Agent Bridge unit test has 9 new checks; 8
  of them fail on 1.7.16 (the ninth pins the PDF refusal's message, which is unchanged).
- Real Chrome, the extract-url runner on 8 synthetic pages: on 1.7.16 all 8 were `ok`, the five walls included (a
  block page, a challenge with an orchestrate script, one with an inline `_cf_chl_opt`, a translated challenge, a
  challenge sent with 503). Now those five are `refused` with the right kind, and the three controls (an article, a
  403 error page, a page with a Turnstile widget) give the same Markdown as on 1.7.16.
- Real Chrome through @page2ai/mcp 0.6.3 (the bridge e2e): a challenge that reloads into the page after 3 seconds
  gives the page; a challenge that never passes and a block page give `EXTRACTION_FAILED` with the wall's sentence. A
  build without this change (1.7.12) returned all three walls as the page.
- 1,958 saved pages (test corpora and earlier probes): the challenge markers are on 2 of them, both saved challenge
  pages, and the block markers on none. The bot-detection script is on 44 ordinary pages.

### Known limits

- A challenge the browser passes in the last seconds before the agent's deadline can end in `TIMEOUT`, and the MCP
  server has no fallback for a timeout.
- Cloudflare's other error pages (1020 access denied, 1015 rate limited, the 52x origin errors) are not recognised
  yet.

## [1.7.16] - 2026-12-12

A table cell keeps its links, code and bold text (P2A-137).

### Fixed

- A `<table>` cell was printed as its plain text, so a link in a cell lost its target: a list page where every title
  links to its own page came out as bare titles. A cell is now rendered like the rest of the page, as @page2ai/core
  renders it: a link keeps its target, code its backticks, bold its stars, and an image is written as its alt text. A
  logo with neither an alt nor a link name stays out, and so does a link with no text (a vote arrow). A `<pre>` in a
  cell keeps its lines, one code span each. Words keep the page's spacing and the letter case of the page's text (not
  the case CSS draws); backslashes and backticks are written as the page has them, and a pipe is escaped so that the
  row stays whole in every GFM reader (micromark splits a row at `\\|`).
- In a cell a button is the text it shows, not `[Button: …]`, and a badge is its text, not `[Badge: …]`; an icon is
  its `<title>` or `aria-label`; the label of a button that shows nothing (an info or a copy button) stays out; a
  `<style>` inside a cell prints no CSS.
- Rows the page does not show (`display: none`, `visibility: hidden`, `hidden`) are dropped, as @page2ai/core drops
  them (core reads only inline styles), and so is a row with no text in any cell, which core keeps.
- The post-processing's link dedupe dropped the second of two table rows that link to the same anchor; it leaves table
  rows alone now. A `<br>` inside a link label is a space, not glued words.

### Measured

- The tables suite (24 checks: a list page, links, code, images, hidden and empty rows, buttons, icons, badges, a
  `<style>` and pipes in cells): 7 pass on 1.7.15, 24 now. Every other suite passes; the shadow-DOM suite's two cell
  checks now expect the cell's link.
- 316 saved pages, 1.7.15 against this build (315 read by both): 209 identical, 106 changed, every change inside a table
  (outside tables only the timing fields and load noise that a 1.7.15-against-1.7.15 control run shows on 38 pages).
  Changed cells by kind: 747 gained code, 270 links, 192 bold; the rest are copy-button glyphs and icon-font ligatures
  dropped, image alts, empty rows dropped, the source case of uppercase headers, and words that were glued now spaced.
- A catalogue site's list page with 400 linked titles, read live: 0 of 400 titles kept their link on 1.7.15, 400 of
  400 now; with the link markup removed, all 404 rows (4 of them headers) read as before.

## [1.7.15] - 2026-12-09

Blocks inside a definition keep their shape, and definition lists built from `<div>` groups are printed (P2A-133,
P2A-134).

### Fixed

- A `<dd>` holding a code block, a list, a table, a quote, a definition list or a second paragraph was printed as one
  `: ` line, so every code example of a Sphinx API page came out as prose. Such a definition is now walked like a list
  item's content: its first paragraph keeps the `: ` mark and each block follows at the list's column, as
  @page2ai/core walks it. There is no definition list in CommonMark, so nothing is indented under the `: ` line. A
  definition that holds only text, one paragraph or a row of `<div>`s prints what it did. docs.python.org
  functions.html: 0 of 43 code blocks before, 43 of 43 now, each equal to Chrome's copy text.
- Terms and definitions wrapped in `<div>` groups (Tailwind's description lists) and text standing in a `<dl>` were
  dropped; they are printed now (P2A-134).
- A `<pre>` whose first `<code>` is not the block's own printed only that `<code>`: a Sphinx grammar block, where the
  `<code>` is one name inside a link, or one `<code>` per line. The code renderer reads the whole `<pre>` then
  (core's half: P2A-135).

### Measured

- 28 definition-list shapes judged by a CommonMark reader (markdown-it-py): 21 fail on 1.7.14, 0 now; the 5 text-only
  shapes print the same bytes. T380's 51 shapes: only the 3 `<dd>` shapes differ. T381's 35 list shapes: none differ.
- 315 saved pages, 1.7.14 against this build: 299 identical, 16 changed; 2 of those were load noise (identical on a
  repeat run), the other 14 each hold a `<dl>`: 3,905 words gained, list items at Chrome's depth on 7 pages more and on none fewer, no new indented code block; the only words
  missing are the link targets of five `¶` anchors whose text now stands in a table.

## [1.7.14] - 2026-12-09

Nested lists stay nested for a Markdown reader, and a paragraph, table or list after a block in a list item stays in
the item (P2A-026).

### Fixed

- The post-processing kept one space of every line's indentation: the link dedupe collapsed the leading run, and the
  normalizer collapsed the spaces after a quote's `>`. A list under `1. ` needs three spaces and one under `- ` two
  (CommonMark 0.31.2, 5.2), so to any CommonMark reader no nested list nested, and a paragraph or a table after a code
  block in a step fell out of its list, which then restarted. The passes now keep the indentation and the spaces after
  `>` as the renderer wrote them, and collapse spaces only in the rest of the line. A joined short line keeps its first
  line's indentation; the comments the passes write (duplicate lines, repeated blocks and images, tab panel duplicates)
  stay in the item they annotate.
- A list nested under a marker wider than three characters (`10. ` and later) moves to the item's content column: three
  spaces under `10. ` did not nest it. @page2ai/core and turndown indent by the marker's width too.
- An item that opens with a list prints its marker with the list's first line (`- - a`), as core writes it. Until
  1.7.13 such an item printed no marker: its list nested under the item before it, and one level further down a list
  line four spaces in became code or joined the paragraph above.

Measured on 35 synthetic list shapes judged by a CommonMark reader (markdown-it, each item's place against the page's
own HTML): 33 of 35 shapes had a misplaced item on 1.7.13, 0 on 1.7.14; a build with the post-processing fix alone had
11 (a list four spaces in read as code, items under `10. ` read as text). On 315 saved pages (1.7.13 against 1.7.14),
the list items a CommonMark reader finds at the depth Chrome lays them out: 5,983 of 9,994 matched items (59.9%) on
1.7.13, 10,196 of 10,197 on 1.7.14 (the one left is a menu label shared by two items); 118 pages gained, none lost, no
new indented code block, no word changed. GitHub's SSH page had two `~/.ssh/config` blocks that a reader took for
indented code with the fences in it: they are fences again.

## [1.7.13] - 2026-12-09

A code block, a list or a table that a page wraps in a `<span>` (or another inline element) inside a list item keeps
its shape (P2A-100).

### Fixed

- **A block inside an inline element in a list item goes below the bullet** (P2A-100). A `<span>`, `<b>`, `<code>`,
  `<font>` or another inline element that holds a `<pre>`, a list, a table, a quote or a definition list was printed
  through the inline renderer: a code sample's lines were joined with spaces and lost their indentation, and a nested
  list or a table became one line of words. The item now takes such an element's children in place, the way Chrome
  breaks a line around a block inside an inline box: the text before and after the block stays on the lines around
  it, and the block goes below the bullet. A link, a button, a label, an element with a role, an icon, a badge and an
  aria-hidden element keep the item's line, as `@page2ai/core` 0.5.2 does for its twin (P2A-099). Of 33 synthetic
  code shapes, 9 now lose the block (21 in 1.7.12): the links, controls and aria-hidden elements that keep the line on
  purpose, a table cell (a GFM table cell holds no code block) and a `<dd>` (P2A-133, next). On 315 saved pages the
  output is unchanged; none of them, and none of 1,108 more saved pages, holds this shape in its main text (three hold
  it in navigation menus, hidden or left out, unchanged too).
- Known: emphasis around such a block is not kept: `<b>bold words <pre>…</pre></b>` prints «bold words» without `**`.

## [1.7.12] - 2026-12-08

A tab that shows a PDF is read: its text layer comes out as the same Markdown the Page2AI MCP server writes (P2A-098).

### Added

- **PDFs open in Chrome's viewer are read** (P2A-098), from the popup and through the Agent Bridge, at any address
  (`/report.pdf`, or `arxiv.org/pdf/<id>` with no `.pdf`). Chrome's PDF viewer lets no extension read what it shows,
  so the extractor fetches the tab's own address again from inside the tab: the same file, with the same cookies as
  the viewer's request, usually from the browser's cache. pdf.js (the build inside unpdf 3.0.0) reads the text
  layer in the tab; nothing leaves the browser.
- The Markdown is `@page2ai/core` 0.5.1's PDF Markdown: one `<!-- page N -->` comment per page (with the printed page
  label, `(printed iv)`, when the PDF has one), each line trimmed and escaped where it would start Markdown structure,
  and `extractor_source: "pdf"`, `pdf_reader`, `pdf_pages`, `pdf_pages_read` in the frontmatter. On 10 real PDFs (2 to
  207 pages: court opinions, a Federal Register rule, an arXiv paper, USCIS and CFR pages) the body is byte for byte
  the server's; the 207-page rule reads in about a second.
- Limits are the server's: 32 MiB, 500 pages, 2,000,000 characters, 20 seconds of reading; a capped read says which
  pages were left out. A PDF without a text layer (a scan), with a user password, or broken is refused with the
  reason, and nothing is copied; the Agent Bridge answers such a PDF with an error, so the MCP server reads it itself.
- The PDF reader is a separate script (`pdf-extractor.js`, 1.4 MB) that only a PDF tab loads; the HTML extractor is
  unchanged. pdf.js's Apache-2.0 license and unpdf's MIT license ship in `licenses/`. No new permission.

### Fixed

- **A click on a PDF tab no longer copies an empty page as a success.** Until 1.7.11 the extractor read the viewer's
  empty host page: after a 6-second wait the popup reported «Done» with 846 characters of frontmatter and an empty
  body, rated quality OK, and the Agent Bridge answered that the page had no text.

## [1.7.11] - 2026-12-07

Content in web components' open shadow roots comes out where the page shows it (P2A-088).

### Fixed

- **Links and text inside open shadow roots are no longer lost** (P2A-088). The extractor reads the flat tree, the
  tree Chrome renders: a shadow host shows its shadow root, and a `<slot>` shows the nodes assigned to it, or its own
  children (the fallback) when nothing is assigned. Before, the inline pass (list items, paragraphs, headings, table
  cells, `<dt>`/`<dd>`, the label of a link or a button) read only light-DOM children, so a menu built as
  `<li><x-item>` with its links in shadow roots printed an empty NAVIGATION block, and a block appended the shadow
  root after the host's light children, so slotted content came before the shadow text around it and a slot's
  unshown fallback was printed.
- A slot hidden by `display: none` or `hidden` hides what it carries, as on the page, and a light child that no slot
  takes is left out (Chrome does not show it). MDN's closed header menus sit in such a slot: an MDN article page gives
  117 fewer menu links, the same as any closed panel. Collapsed sections of the Spectrum Web Components sidenav are
  left out the same way, and its open sections now sit in the NAVIGATION block, once each (1.7.10 printed them after
  the main content, some twice, and left the block empty).
- **A custom element that holds a paragraph, a code block or another block inside a list item is walked like a
  `<div>` wrapper** (part of P2A-100): a `<devsite-code><pre>` in a numbered step (Google's developer documentation)
  keeps its code as a fenced block under the bullet instead of one line, and Starlight's file tree in a step keeps its
  directories. A custom element with a `role` is still printed as a button, tab or combobox. A `<pre>` inside a
  `<span>` in a list item is still folded into the item's line (P2A-100 stays open for it).

Measured old (1.7.10) against new: 26 synthetic shapes, of which 1.7.10 passes the 8 controls; 315 saved pages, 2
changed (the MDN menus and the Starlight file tree), none unexplained; live pages, each build in its own load and
1.7.10 loaded twice for the page's own noise: the Home Assistant demo's sidebar links get their labels, Material
Web's site navigation appears, Shoelace's and Lit's dialog buttons and links get their labels, Wikipedia and
example.com are unchanged. 3,000 list items with shadow links take 1.19-1.22 s instead of 1.04-1.15 s with twice the
text; a plain list of the same size and a 12-level chain of slots take the same time as before. A closed shadow root
(`mode: 'closed'`) is still not readable from the page.

### Added

- Tests: `.e2e/e2e-shadow-dom.mjs`, run in CI: the shapes above with light-DOM twins as the control.

## [1.7.10] - 2026-12-07

The popup links to Page2AI's source on GitHub.

### Added

- **A «★ GitHub» link at the right of the popup's footer** (BL-69). It opens
  https://github.com/igorsaevets/page2ai-extension in a new tab. It is plain HTML: the extension stores nothing for
  it, counts nothing and sends nothing; the page loads only when you click it. The bridge status now sits beside its
  switch and is cut with an ellipsis if a long label meets a narrow footer.
- The README asks once, near the top, for a star on GitHub; no reward is offered for one.
- Tests: `.e2e/e2e-popup.mjs` checks the link's address, new tab and `noopener`, and that it stays inside the footer
  on one line beside the longest bridge status.

## [1.7.9] - 2026-12-07

The YAML frontmatter reads back as the page's text when a title or another field holds a backslash or a control
character (P2A-126).

### Fixed

- **Frontmatter values are written as YAML parsers read them** (P2A-126, the extension's half of @page2ai/core
  0.4.36). Only `"` was escaped inside the double-quoted values, so a title such as `C:\Users\Igor`, a regex or a LaTeX
  fragment made a block YAML parsers refuse (`\U` starts an 8-digit escape, `\q` is no escape at all), a title ending
  in `\` escaped its own closing quote, and `C:\temp\new` parsed as a tab and a line feed. Control characters in a
  title or a description (set by a page's script, or in a `<meta>` tag) were written raw, and PyYAML refuses them.
  Every value now goes through core's writer: the title, the description, the OpenGraph, Twitter and article fields,
  the tags, the page's address (the URL parser keeps a backslash in the query) and the frontmatter of the export after
  a crash, which escaped nothing in the address and only `"` in the error message. `\` and `"` are escaped, a line
  feed, carriage return and tab are written `\n`, `\r`, `\t`, the other control characters, U+2028, U+2029, the
  byte-order mark, U+FFFE and U+FFFF as 4-digit unicode escapes, and a lone surrogate as U+FFFD; each value is also a
  JSON string. Ordinary values are written as before. A program that took the text between the quotes as it stood
  now sees `\\` for each backslash: read the block as YAML, or each value as JSON.
- Tests: `scripts/yaml-scalar.test.mjs` pins core 0.4.36's output for 91 inputs and checks every code point; the new
  e2e suite `.e2e/e2e-frontmatter.mjs` parses the frontmatter of ten fixture pages, the export after a crash among
  them, as YAML 1.2 and 1.1 and compares each field with the page; 1.7.8 fails it.

## [1.7.8] - 2026-12-06

A heading's own anchor link and a code frame's «Terminal window» label are no longer printed (P2A-103).

### Fixed

- **A heading comes out alone, without its self-link** (P2A-103, the twin of @page2ai/core 0.4.29's P2A-095). Docs
  sites put a link to the heading beside it so a reader can copy the section's address; the extension printed it:
  a `- [Section titled “…”](…#id)` list item under every Starlight heading (page2ai.net's own docs included), `[¶](…)`
  after MkDocs and Sphinx headings, `[Permalink: …](…)` under GitHub READMEs, and the anchors of Docsy, Gatsby,
  Nextra, AnchorJS and Bootstrap. As in core, the sign is the link's target and place, not a class: a `#fragment`
  link naming the heading (its id, the link's own id, GitHub's `user-content-` id, an empty anchor element right
  before it, or the section or wrapper it opens), inside the heading beside its own words or right before or after
  it. A link that holds the heading's words, a table of contents, «Back to top» and an icon link's screen-reader name
  stay. The title dedupe now compares an H1 without its pilcrow, so MkDocs' `# Title` is not printed twice.
- **Expressive Code's terminal frames lose the «Terminal window» label.** The screen-reader text of a frame's caption
  was printed as a quoted line over the code and as the fence's title (`title="Install the packageTerminal window"`
  for a titled frame). Text that is visually hidden inside the caption of a figure holding code is now left out: by
  the utility class, as in core, or by its 1 px clipped box. A new e2e suite (`.e2e/e2e-heading-links.mjs`) runs
  core's 33 shapes with and without the sites' CSS; 1.7.7 fails 35 of its 70 checks.

## [1.7.7] - 2026-12-05

Tables built without `<table>` come out as Markdown tables (P2A-123).

### Fixed

- **A table made of `<div>`s is a table in the Markdown** (P2A-123). Pages that draw a table with CSS (spinorama.org's
  speaker and headphone rankings: a CSS grid whose items are the cells, or a stack of flex rows whose cells share their
  column edges) came out one cell per line: the header row became a `#` heading, rank numbers became step markers, and
  a row's values ran together on one line. Such a layout now renders as a Markdown table with its header, links kept in
  their cells and values stacked with `<br>`; the same goes for ARIA tables (`role="table"`, `"grid"`, `"treegrid"`).
  A layout becomes a table only when a reader would see one (three rows or more, two columns or more, cells on shared
  column edges, short flat cells, no text outside them, and a header row: bold above rows that are not, or text above
  a column of numbers); card grids, link grids, forms, feature rows and key-value lists render as before. The option
  `rebuildLayoutTables` turns it off. A 300-page sweep and a new e2e suite (`.e2e/e2e-div-tables.mjs`) check both.

## [1.7.6] - 2026-11-28

The tab-panel dedupe no longer cuts code blocks (P2A-102).

### Fixed

- **A code block is taken out whole or left whole by the tab-panel dedupe** (P2A-102). The extension writes every tab
  panel under its tab button, and the main flow can hold the same content again (when the capture could not name the
  panel's element, or when the page shows the same code twice). A pass removes that repeat, but it compared lines one
  by one, code and fence lines like prose: any run of three or more lines that a panel also had gave way to a comment.
  A block that ended like a panel's block (a Vercel code group, whose tabs all end in `  },` / `};`) lost its last
  lines and its closing fence, one that began like it lost its opening fence, a whole duplicate with a blank line in it
  lost the part before that line, and lines shared in the middle were cut out with the comment left inside the code.
  A Markdown reader then took the rest of the page for code, or read code with lines missing. A code block is now one
  unit: it gives way, fences included, only when its lines are those of one of the panels' code blocks (each line
  trimmed, blank lines aside, in order); otherwise it stays as written, and no run of prose lines reaches into it. A
  panel marker inside code is code, and a block that sat on a list item's marker line or in a quote leaves the
  comment behind that marker.

Measured on 315 saved pages (the T276 corpus, the Starlight sample, the T287 live sample), 18 of them with tab panels:
1.7.5 wrote the dedupe comment 12 times on 5 pages, 11 of them inside a code block (one only because an earlier cut on
its page had left a fence open); the twelfth replaced a field's own example on an API reference (docs.tavily.com)
because its four lines also occur in a larger response sample. 1.7.6 writes it once, for the one block that repeats a
panel's block whole (vercel.com). On those 5 pages 8 code blocks
changed, 6 of them are now exactly Chrome's copy (1.7.5: none) and the other 2 (clerk.com) have no copy on the page to
compare with; on vercel.com the fence closes again, so the 151 lines after it read as prose. 305 pages are unchanged;
the other 5 changed pages have no tab panel, and their 1.7.6 output equals 1.7.5's in a second run (page load timing).
A control run of 1.7.5 against itself changed 2 pages, none in code. The 45 synthetic code blocks still come out as
Chrome copies them, and the tab-panel end-to-end checks pass (63 of 63).

## [1.7.5] - 2026-11-28

Code in list items and quotes keeps its lines and indentation (P2A-101).

### Fixed

- **A code block in a list item or a quote is code to every cleanup pass** (P2A-101). The passes that clean the
  Markdown after rendering (spaces, repeated and short lines, punctuation, links) leave code alone, but they knew a
  code fence only at the start of a line. A list item that opens with a code block has its fence on the marker line
  (`1. ````), and a quote writes `> ` before every line, so those fences went unseen: quoted code lost its indentation,
  its repeated and link-shaped lines were collapsed, and two blank lines in it became one `> >` line; a list item that
  opened with a code block made the passes take its closing fence for an opening one, so every later code block of the
  page was cleaned as prose (`def f():` / `    return 1` came out as `def f(): return 1`) and the prose between them
  was left alone as code. A fence is now read as CommonMark 0.31.2 reads it, behind list markers, quote marks and
  indentation in any nesting, with the rule of `@page2ai/core` 0.4.28: a backtick fence has no backtick after it (a
  line that opens with a code span is prose), and a fence closes only on a run of its character at least as long with
  nothing after it.
- **A code line keeps its trailing spaces and tabs, and a line of spaces keeps them**, as Chrome copies them and as
  `@page2ai/core` writes them. They were stripped, which also removed the one space that marks an unchanged empty line
  of a unified diff. Under a list item such a line is indented like the rest of its block.
- **Two blank lines in a quote stay two quote lines.** The short-line pass joined them into `> >`, an empty quote
  nested between two paragraphs. Text that only starts with `>` (`>10 PiB`) is joined as before.

Measured in Chrome against the text it copies, judged by a CommonMark reader (markdown-it-py): 45 of 45 synthetic code
blocks at the top level, in list items, in quotes and in their nestings (1.7.4: 21). On 315 saved pages (the T276
corpus, the Starlight sample, the T287 live sample): 297 unchanged; 50 code blocks on 13 pages changed, 47 of them are
now exactly Chrome's copy (1.7.4: none), 49 changed only in trailing spaces and one nginx.org block got its alignment
back; the other 3 were not Chrome's copy before either (a REPL tooltip, a trailing line of spaces that a block's ends
drop, and a block whose end the tab-panel pass cuts, P2A-102). Outside code 6 pages changed: the `> >` lines of 4
pages, two lines no longer joined around a bare `>`, and trailing spaces kept on lines that a CommonMark reader takes
for an HTML block. A control run of 1.7.4 against itself on the same pages changed none.

### Tests

- `scripts/md-fences.test.mjs` (in CI): every pass, the optional ones switched on, over the renderer's output for code
  in a list item that opens with it (a bullet, item 10, a nested item), in a quote, a nested quote, a list in a quote
  and a quote in a list item, a `~~~` fence holding ```` ``` ````, repeated and link-shaped code lines, trailing spaces
  and a diff, a line that opens with a code span, and a quote's blank lines; the tracker alone on closing fences,
  markers without a space, and 150 nested quote marks (linear time). 20 of 20 pass; 1.7.4's passes fail 19.
- `.e2e/e2e-code-blocks.mjs`: a `/containers` route, each block judged against Chrome's copy: a list item that opens
  with a block, a top-level block after it, a nested item, a quote, a list in a quote, a quote in a list item, a diff
  under a list item. 21 of 21 pass; the 1.7.4 agent fails 6 of the 7 new cases.

## [1.7.4] - 2026-11-28

Code blocks come out with the lines Chrome copies from them (P2A-093).

### Fixed

- **A code block's lines are the lines Chrome copies from it** (P2A-093). Expressive Code, the code blocks of every
  Starlight site (page2ai.net's own pages among them), writes each line as a `<div>` with no newline character between
  lines. The extension took, out of five candidate texts, the one with the most leading indentation and, on a tie, the
  page's `textContent`, so a block whose lines were not indented came out as one line
  (`cd scannerspython fetch_failures.py --selftest…`), in the popup and in the agent script the Agent Bridge uses. The
  same tie glued lines that end in a `<br>` (Docusaurus), and a line-number gutter was printed into the code. A block's
  text is now the text Chrome copies from it: a line starts at an element laid out as a block, a `<br>` breaks the
  line, a `<p>` leaves a blank line, table cells are separated by a tab, a newline character between the items of a
  flex, grid or table container makes no line (Chrome renders no whitespace-only text there; rehype-pretty-code and
  other Shiki setups lay `<code>` out as a grid of line spans with a newline between them), and text Chrome does not
  copy (`display: none`, `visibility: hidden`, `user-select: none`, such as a line-number gutter or a `$` prompt) is left
  out; a blank Expressive Code line is one blank line, not the two that `innerText` reads. A block with no layout of
  its own goes by tags, as `@page2ai/core` 0.4.27 does. Measured in Chrome against the text it copies: 30 of 30
  synthetic layouts (1.7.3: 9), and on real pages every Expressive Code block of the Starlight sample.

### Tests

- `.e2e/e2e-code-blocks.mjs` (in CI): Expressive Code lines, a blank line, a gutter, `<br>` lines, spans laid out as
  blocks, a grid of line spans, a table, text Chrome does not copy, a block in a closed `<details>`, a block with no
  layout, and newline and Shiki blocks as the control. 14 of 14 pass; 1.7.3 fails 9 (this line said «13 of 13» until
  1.7.5: the grid case was added in the same release).

## [1.7.3] - 2026-11-21

The Agent Bridge reads apps that draw their content in animation frames (P2A-084).

### Fixed

- **A page the Agent Bridge opens gets animation frames while its tab is in the background** (P2A-084). The bridge reads
  in a tab it opens without showing it, and Chrome runs no `requestAnimationFrame` callbacks in a tab that is not shown,
  so a renderer that draws in frames never finished there. Stencil before 4.44 is the measured case: it hides every
  component until its first render (`visibility: hidden` until `.hydrated`) and renders in a frame-scheduled queue, so
  an Angular control panel built on it came back as its shell, with the navigation empty, and its text shrank during the
  wait (`client_render_chars: "4991 -> 152"`). The bridge now registers a small main-world script for the host it opens,
  just before the tab opens, and removes it once the tab has loaded: while the document is hidden, a frame request
  becomes a 16 ms timer, which is what Stencil 4.44 and later do themselves. Measured through the bridge in Chrome 158:
  a page on Ionic 7.8.6's Stencil runtime gave 0 of 30 menu items and 0 of 6 table rows, now 30 and 6, the same as with
  the tab in front; pages without frame-drawn content come out the same as before. The popup's own extraction runs in
  the tab you are looking at and is unchanged. A page that redirects to another host loads without the script.

## [1.7.2] - 2026-11-20

App interfaces such as Google Search Console come out without their interface noise (P2A-063..P2A-067, P2A-069).

### Fixed

- **Icon fonts are no longer printed as words** (P2A-063). Material Icons, Material Symbols and Google Symbols draw an icon from a word (`help_outline`, `home`, `keyboard_arrow_down`) or from a private-use code point; that word or glyph stood before menu items (`home Overview`) and named icon-only buttons (`[Button: notifications]`). Text set in such a font, and a text node made only of private-use characters, is left out; text that mixes them with letters stays. An icon that names itself (`role="img"` with `aria-label`) prints that name.
- **Controls and links whose visible text is empty are named by their attributes**: `aria-labelledby`, then `aria-label`, then `title`, in the order accessible-name computation uses (`[Button: Unread messages: 11]`, `[GitHub repository](…)` instead of `[link](…)`). A link whose content is an image still prints the image's text, so an account avatar's label (a name, an e-mail address) is not printed.
- **Text nobody sees is not page content** (P2A-064): an `aria-hidden` element cut to a 1 × 1 px box (Search Console's tooltips, parked at x = −10000) and a live region cut to a 1 px box (an SPA's route announcer, «Loading…»). Screen-reader-only text that is neither stays, and so do visible `aria-hidden` text and a collapsed panel.
- **A listbox that shows only its chosen option** (a filter, «Rows per page») prints `[Listbox: Number of rows per page | selected: 10]` instead of every option on a line of its own (P2A-065). A listbox whose options are all shown renders as before.
- **`role="heading"` is a heading** at its `aria-level` (level 2 without one) (P2A-066).
- **An `<a>` without `href` is not a link** (P2A-067): it prints as a button (`role="button"`) or as its text, not as a link to the page itself. `href=""` stays a link to the document. An `<iframe>` without a source is no longer listed as an embed of the page, and `canonical` is empty when the page declares none instead of repeating its address.
- **The quality ratio leaves link targets out** (P2A-069). On a page of links the URLs were most of the Markdown, so the block said `OVER-EXTRACTED-NOISE`; a new line gives the text length, and the advice no longer names settings the popup does not have.

Not in this release: a chart drawn in SVG still leaves no trace in the Markdown (P2A-068).

## [1.7.1] - 2026-11-10

### Fixed

- **List items built from `<div>` and `<p>` wrappers** (P2A-025), the way React and Tailwind apps render feeds, review lists and settings: an item used to be printed through `textContent`, so words glued at every block boundary («sentence.Docs»), links lost their URLs, code lost its backticks and hidden text was printed. An item now renders in document order like `@page2ai/core`: its inline content on the bullet line, each paragraph or block below it, indented under the bullet. A wrapper that holds only inline content stays on the bullet line.
- **A `<pre>`, `<table>`, `<blockquote>`, `<details>`, `<figure>` or `<dl>` directly inside a list item was dropped.** It now renders under its bullet: the code of a «1. Install:» step, a sidebar group in `<details>`. On the 39 saved test pages, 65 fenced code blocks came back on six pages, and no page lost a code block, table row or heading.
- **Any other element in running text** (a `<div>`, `<section>`, `<label>`, a custom element inside a paragraph, heading or link) renders its children instead of its `textContent`: links and code inside it survive, hidden parts stay out.
- **Link text leaves out hidden parts**: a `hidden` «(opens in new tab)» span, or a `visibility:hidden` copy of a tab's label that reserves its bold width («Overview Overview»).
- **Button labels** keep a space between block-level parts («Search ⌘K», «Navigation Get started Introduction») and leave out hidden text.
- **A section under `hidden="until-found"`** (a collapsed panel the browser's find-in-page opens) is kept, as `@page2ai/core` keeps it.
- A heading's self-anchor whose only text is a zero-width space (VitePress, Mintlify) is no longer printed as `[​](#anchor)`.

## [1.6.0] - 2026-10-26

### Added

- **The Agent Bridge pairs with a key** (protocol `page2ai-bridge/2`, `@page2ai/mcp` 0.6.0 or later). The first time the switch is turned on, Page2AI makes a random key; the popup shows it (*Show*, *Copy key*, *New key*) and says where it goes: the MCP server's `PAGE2AI_BRIDGE_KEY` (in Claude Desktop, Page2AI's *Agent Bridge key* setting). On every connection the server must prove it knows the key before Page2AI sends its own proof or opens any page: a program that took port 3025 while no server ran gets nothing. Until then any such program could have Page2AI open pages in the signed-in browser and send it their text. The popup names what is wrong: no server, a server without the key or with another one, a program on the port that is not Page2AI (also one that takes the connection and never answers), an outdated server, another browser connected; with several MCP clients it says that the first one started holds the port. Firefox pairs the same way, with no origin to copy.
- **Agent Bridge** (#9, PR #34): an off-by-default switch in the popup connects Page2AI to `@page2ai/mcp` on `ws://127.0.0.1:3025`. An agent's `page_to_markdown` call with a URL then opens the page in a background tab of the user's browser (cookies, page scripts), runs the extractor and returns its Markdown. Sign-in pages of Google, Microsoft, Apple and AWS are refused.

### Fixed

- **The Agent Bridge could not convert any page with the shipped manifest.** It opens a background tab and injects the extractor there, but `activeTab` covers only the tab the user invoked Page2AI on, so every request failed with «Cannot access contents of the page» (reproduced with Chrome and `@page2ai/mcp` 0.5.1). The CI build grants `http://127.0.0.1/*` statically, which hid it. Turning the switch on now asks for site access (`optional_host_permissions`, http and https); an update that adds an optional permission does not disable the extension. Without the access the bridge refuses before opening a tab (`PERMISSION_REQUIRED`), and turning the switch off gives the access back.
- **The switch did nothing on pages the popup cannot extract** (the New Tab page, the Web Store): it was wired after the popup's early returns for those pages. It now works everywhere, and the popup shows the real connection state instead of «connecting…».
- **Only `http:` and `https:` URLs reach the bridge**: the old list of refused schemes let `file:`, `data:` and `blob:` through.
- **The bridge checks the page a tab ended on, not only the URL it was asked for.** After a redirect, the landed page must pass the same checks before the extractor runs there: a web scheme, not a sign-in page on the list, site access, and not a loopback, private, link-local or shared address written as an IP literal (or a `localhost` name). Before, a public page that redirected to a router's admin page got extracted, and only the MCP server's own check of the landed URL kept the text from the agent. The result is checked once more when it arrives.
- **A server started after the browser is reached on its own.** The retry was a `setTimeout`, which dies with the service worker after 30 s idle, so a server started later was found only when some tab event woke the worker. An alarm (new `alarms` permission, no install warning) now retries every 30 seconds while the switch is on and nothing is connected, and the worker starts with the browser.
- **The agent's `include_images` and `include_frontmatter` are honoured.** The server sent them and the extractor ignored them: images and the frontmatter came back whatever the agent asked. The popup's own extraction is unchanged. `include_frontmatter: false` also holds when the extractor crashes and falls back to the page's plain text, which carried its own frontmatter block.
- **The extractor runs only in the document the bridge checked.** The injection named the tab, not the document, so a script or meta refresh that committed another page after the landed-page check got the extractor. The options call now reports the document it ran in, that document's own URL is checked, the extractor is pinned to it (`documentIds`), and the extractor runs only where the options were staged: with the back/forward cache on, Chrome 155 runs a pin on the previous document in the new one. A result sent by any other document is refused. The result is checked against the sending document's URL, not the tab's.
- **The bridge refuses every literal address and name the MCP server refuses**, not only loopback, private, link-local and shared ones: benchmarking, multicast, reserved and broadcast, documentation and IETF ranges, NAT64, 6to4 and Teredo forms (each can embed an IPv4 address), discard, and the cloud metadata names `metadata` and `metadata.google.internal`. The lists are `@page2ai/core`'s.
- **A blank or crashed extraction is no longer handed to the agent as the page.** A page with no text of its own (an empty page, an app that had not rendered) came back as a title and empty content markers, and a crashed extractor's plain-text fallback came back as if it were the page's Markdown. Both now answer `EXTRACTION_FAILED`, so the MCP server reads the page itself and tells the agent why.
- **An update of Page2AI is installed while the Agent Bridge is connected.** Chrome installs a downloaded update only when the extension's service worker is not running, and the bridge's ping every 20 s keeps it running, so with an MCP client open the update would have waited for the browser's restart. Page2AI now reloads into an update as soon as no bridge request is in flight (at most two minutes after it arrives); the bridge reconnects by itself. Firefox, which reloaded into an update at once, now also lets a bridge request in flight finish first. The popup's text for an outdated MCP server says that quitting and reopening the MCP client is the update for `npx -y page2ai-mcp`.
- **A tab the bridge opened stays the agent's.** Extracting it from the popup started a second run whose result, made with the popup's options, was sent to the agent in place of the bridge's own and closed the tab under the user. The popup now refuses such a tab, the bridge answers only with the result of the run it started (an id staged with the options and echoed in the result), and the popup neither shows a bridge run's result nor copies it to the clipboard.

## [1.5.1] - 2026-10-18

### Changed

- **Built with Vite 8.3.4 (rolldown 1.2.14)** (BL-11). Its newer Oxc minifier writes `extractor.js` and the popup script differently: an early `return` or `continue` becomes an `else` branch or a conditional expression. With minification off, Vite 8.2.2 and 8.3.4 emit the same code, and the old and new `extractor.js` give the same Markdown on the 39 saved test pages with default and with all optional outputs on. Nothing else in the package changes.

### Fixed

- **A space before a word that starts with a punctuation mark is kept** (P2A-016). The punctuation cleanup removed every space before `.`, `,`, `!`, `?`, `;` and `:` outside code blocks and tables, so «the .md twin» came out as «the.md twin», inline code `ls .` as `ls.` and `x = a ? b : c` as `x = a? b: c`, a list item `- .gitignore` as `-.gitignore` (no longer a list item) and a heading `## .NET` as `##.NET` (no longer a heading). It now removes only the space the renderer puts between an element and the mark that ends it (`**Note** :`, `[docs](url) .`): the mark must be followed by a space, the end of the line, `**` or `]`, and inline code and the line's list, heading and quote markers are left alone. On 39 saved pages, 14 changed, by 44 restored spaces; three headings and three list items came back, nothing else moved. Still removed: a space the page itself puts before a mark that ends a word («installation , set up»), which the output cannot tell from the renderer's.

### Security

- **Build tools with advisories updated** (BL-11): sharp 0.35.5 (GHSA-wq5f-xc86-pv6w, librsvg CVE-2026-96889; used only by the scripts that draw the icons and the store screenshots) and source-map-js 1.2.2 (GHSA-68fv-2mgg-jv7q, inside the build). Neither is part of the extension.

[1.5.1]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.5.1

## [1.5.0] - 2026-10-17

### Removed

- **The official-Markdown lookup: Page2AI now takes the content only from the page** (BL-49). Up to 1.4.0 every extraction asked the site for `/llms.txt`, `/docs/llms.txt` and `/llms-full.txt`, and could return the page's `.md` copy instead of the page or append it below the page; such copies are often older than the page. The extension and the agent script now make no network request; the page may still load its own content when the extension scrolls it or opens its tabs, as when you do. `.e2e/e2e-agent.mjs` and `.e2e/e2e-title-dedupe.mjs` serve an `llms.txt` and `.md` copies and require that neither world requests them. In `.e2e/e2e-agent.mjs` every route also answers a Markdown Accept header with its copy, a request for a route that is not a navigation counts as extra, and a control at the start makes such a request and requires the server to count it. The agent build fails if the bundle uses a browser network API (`fetch` in any spelling, `WebSocket`, `WebTransport`, workers and the rest) or anything else that makes the browser load an address: an element it creates or points at a URL, a navigation, a global reached by a computed name, a copy made in the page's document (T136 panel: `globalThis['fetch'](url)` passed the first version). Gone with it: the `official-md` status, the `officialMarkdownMode`, `trustedOfficialMarkdownHosts` and `officialMarkdownMinRatio` options, and the MDX clean-up that ran only on those copies. [PRIVACY.md](PRIVACY.md) describes both versions.

### Fixed

- **Copies of a part of the page load nothing.** To read a tab's label, and the text around a group of tabs, the extractor copied that part of the page with `cloneNode(true)`, in the page's own document. Chrome then fetched the lazy images in the copy that the page had not loaded yet and requested its video and audio again: 3 requests in a headless Chrome check against a no-store server, 1.4.0 included. Copies are now made in a separate document with no browsing context (`inertCopy` in `lib/core/dom.ts`): 0 requests and the same text.

### Added

- **Agent script: the extension's extractor as a page script, for AI agents that open pages through a browser automation tool** ([agent/README.md](agent/README.md)). `npm run build:agent` builds it in two shapes, for Chrome DevTools MCP (`evaluate_script` with `sourcePath`) and for Playwright MCP (`--init-script`), and the Markdown equals the popup's, on signed-in pages too. From this release on, `page2ai-agent.js`, `page2ai-agent.fn.js` and their `page2ai-agent.SHA256SUMS` are attached to every GitHub Release, built from the tag.

[1.5.0]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.5.0

## [1.4.0] - 2026-10-16

### Fixed

- **Tab capture clicked buttons that were not tabs, and that changed the reader's page.** Tab capture runs in every extraction profile except `none`, and it took many ordinary controls for tab strips: editor formatting toggles, the choices of a toggle group, popover and disclosure triggers, dialog-footer buttons in languages other than English, Russian, Belarusian and Ukrainian, buttons inside a tab panel, the close and add buttons of a closable tab strip, and a button owned by a form through `form="id"`, which submitted that form. Discovery now needs positive evidence. Inside `role="tablist"` only declared tabs are clicked (`role="tab"`, or Bootstrap's `data-bs-toggle="tab"` / `"pill"`). Elsewhere a group needs two signals, at least one of which names a tab (a tab container class, a tab class on every button, distinct `data-tab` or `aria-controls` targets, `data-state` active/inactive) rather than only a selected look, and class names are compared as whole tokens, so `btn-primary` is no signal. Toggles, radios, checkboxes, menu items, `aria-current` page/step, carousel slide pickers, `command`/`commandfor`/`popovertarget` invokers, buttons with a form owner, toolbars, button groups, pagination, steppers, dialog footers and alert dialogs are refused structurally, and one such control refuses its whole row. A first-click guard stops a group when its first click neither selects the button, nor shows the panel it controls, nor changes the text. There is no "undo" click, and the original tab is restored only in a confirmed group and only to a state that was observed. The text safety net that refuses action labels gained 13 languages (ES PT FR DE IT PL TR VI ZH JA KO AR ID), every word taken from WordPress core or Ant Design locale strings and matched on Unicode word boundaries; the Russian `логин` pattern had never matched, because JavaScript `\b` is ASCII-only, and now does. Covered by `.e2e/e2e-tab-panels.mjs`, now 63 checks: 11 new negative fixtures count clicks inside the page, 3 positive controls (W3Schools, Bootstrap 5, Radix Tabs) must still capture, and 23 of the checks fail on the code before this change, the `form="id"` form being submitted 5 times among them. An A/B of the old and the new classifier over 14 saved documentation pages finds the same tab groups, 0 dropped and 0 added, after one fix it caught: Sentry's `npm | yarn | pnpm` code tabs, marked by a `code-tabs-wrapper` container and `data-active`.

- **The aggressive profile closed its dropdowns with a synthetic Escape on the document, which also dismissed the reader's own dialog or edit.** No synthetic Escape is sent anymore. A menu the extractor opened is closed by clicking its trigger again while `aria-expanded` is still `"true"`, and is otherwise left open; triggers with `aria-haspopup="dialog"` are no longer clicked at all.

- **Ordinary action buttons were clicked as if they were tabs** ([#12](https://github.com/igorsaevets/page2ai-extension/issues/12)). Any two `<button>` elements sharing a parent counted as a tab group, so controls such as Like, Bookmark, or the Vietnamese «Xóa» (delete) and «Đăng ký» (subscribe) were clicked during extraction; a local fixture recorded clicks on all four. Groups without tab semantics are skipped, and the entry above tightens this further.

- **On card-grid pages the first `<article>`, often a short card, was taken as the page's content root.** The client-render wait then read a fully rendered documentation index as empty and waited out its whole budget (up to 6 s), and tab discovery and `<details>` expansion were scoped to the wrong subtree. An `<article>` now becomes the root only when it holds at least half of its container's text or is three times larger than every sibling `<article>`, the rule `@page2ai/core` has used since 0.1.4.

- **Tab-panel content visible in the DOM was dropped when its capture failed, and code-toolbar buttons were clicked as if they were tabs** ([#11](https://github.com/igorsaevets/page2ai-extension/issues/11)), reproduced on `ai.google.dev/gemini-api/docs/thinking`, where 4 of 5 sample groups lost their code entirely (the streaming `Alice…` sample was nowhere in the output). Three mechanisms, all fixed. (1) *Duplicate panel ids:* Google's devsite gives every tab group the same panel ids (`tabpanel-python`…), and `aria-controls` resolution via document-wide `getElementById` always returned the first group's panel — every later group captured group 1's content, saw a "duplicate" and exported nothing; ids now resolve near the button (closest ancestor containing a match) before falling back to the document. (2) *Weak dedupe signature:* panels were deduplicated by their first+last 200 chars, and code samples for the same API share exactly those (same imports, same closing lines) — different content was suppressed as duplicate; the signature now includes length and a full-text hash, so only byte-identical panels dedupe, and their skipped location says `TAB PANEL DUPLICATE OF A PANEL EXPORTED ABOVE` instead of pretending the content moved. A panel is marked as relocated only at the moment its content is actually exported, and a panel too large to relocate stays in place in full rather than exporting truncated. (3) *Toolbar chrome as tabs:* buttons inside `<pre>`/code toolbars and feedback/rating widgets (`Dark code theme`, `Copy code sample`, `Helpful`) were discovered as tab groups and clicked — a theme toggle click persists in the reader's site preferences; the exclusion is structural (localized labels defeat text patterns) and matches the live devsite markup (`devsite-thumb-rating`, measured — the thumbs carry no "feedback" class, which is how the first cut of this rule missed them; caught by the review panel). A button with real tab semantics (`role="tab"` or `aria-controls`) is exempt, so genuine tab widgets on pages about feedback products still capture. A truncated delta export no longer suppresses the full in-place render of a visible panel, and a malformed `aria-controls` id degrades to the document lookup instead of aborting the tab phase. On the reproduced page: code blocks 4 → 16, zero capture failures, extraction ~11 s faster. Covered by a new e2e suite (`.e2e/e2e-tab-panels.mjs`, in CI): duplicate-id, true-duplicate, toolbar-not-clicked (with click counters) and oversize-panel fixtures, 16 checks, 9 of which fail on the pre-fix build. The dev harness now also saves the extractor's progress stream (`<slug>.progress.txt`) — the record that located all three mechanisms.

- **Extraction died — and could navigate the user away — on pages whose tab widgets change the URL without pushing a history entry** ([#10](https://github.com/igorsaevets/page2ai-extension/issues/10)), Google's developer docs (`ai.google.dev`) being the reproduced case. Tab capture undid URL drift with `history.back()`; on replace-style drift there is no entry to go back to, so the browser left the page entirely, the injected extractor died mid-run and the popup waited forever. The restore now picks its mechanism by the `history.length` delta since the last restore: strict growth means the click pushed an entry above ours, so `back()` pops it cleanly (no Back-button pollution, the site's own `popstate` handling fires); no growth means replace-style drift, restored with `history.replaceState` — same document, a navigation is impossible by construction — putting back the history state captured at extraction start, not the widget's. The baseline resyncs after every restore because `history.length` never shrinks on `back()`. Covered by a new e2e suite (`.e2e/e2e-url-drift.mjs`, in CI): replace-drift and push-drift fixtures, both must complete, capture both tab panels, leave the tab on the page and leave the history stack unpolluted. Also adds `.e2e/extract-url.mjs`, a dev utility that runs any live URL through the real extension pipeline (`--lang en-US` by default so results do not depend on the machine locale) and saves markdown + quality meta + the rendered page's innerText — the harness that caught the bug.

- **Duplicate H1 when the page's own `<h1>` equals `document.title`** ([#8](https://github.com/igorsaevets/page2ai-extension/issues/8), port of [page2ai-core#9](https://github.com/igorsaevets/page2ai-core/issues/9)). The output opens with a synthetic title heading, and the DOM walk then rendered the page's own `<h1>` — on most well-formed pages the same string, so files started with two identical H1s (reproduced in-browser on `example.com` and `iana.org/help/example-domains`). The first heading the walk meets is now skipped when its normalized `textContent` equals the title; the dedupe window closes at that first heading either way, so an identical heading later in the page is content and still renders. The comparison runs on `textContent`, not the rendered markdown, so escaping cannot defeat it. The official-markdown short path got the matching treatment: a mirror whose first line is the same H1 no longer duplicates it. Covered by a new e2e suite (`.e2e/e2e-title-dedupe.mjs`, in CI): duplicate, distinct-title, later-identical-heading, markdown-specials, empty-title (over-removal guard) and official-mirror fixtures, 13 checks.

### Security

- **A site's `llms.txt` could lead the extension to fetch Markdown from another origin.** Cross-origin `.md` candidates listed in `llms.txt` are now checked against the trusted-hosts list in every `officialMarkdownMode` (the `always` and `page-specific` modes used to follow them), cookies are sent to the page's own origin only, and allowed cross-origin documentation hosts get anonymous requests. The code now does what PRIVACY.md promises.

### Changed

- The Chrome manifest's `author` contact is now `support@igorsaevets.com`.
- Built with WXT 0.21.4 (was 0.20.27); Vite is now an explicit dev dependency.

### Internal

- Releases are uploaded to and submitted through the Chrome Web Store API V2 by `scripts/cws-v2.sh`, tested in CI by `scripts/cws-v2.test.mjs`. It replaces a third-party action that spoke API V1, which Google stopped serving on 2026-10-15. The `Chrome Web Store status` workflow reads the store through API V2 and asks Chrome's public update service whether the item is actually live.

[1.4.0]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.4.0

## [1.3.0] - 2026-07-27

### Added

- **Client-rendered (SPA) page support.** Pages that render their content in the browser after load were previously captured as an empty shell. The extractor now waits for content before it reads anything.

  The existing `waitForDomToSettle` helper answers "has the DOM stopped changing", and on a client-rendered page that is the wrong question: an empty `<div id="root">` with a fetch in flight is perfectly quiescent, so a settle-based wait resolves immediately and the shell gets converted. The new gate in `lib/core/spa-readiness.ts` waits for *content* instead. It samples a two-part signal (character count and content-element count of the primary content root), requires it to hold still across consecutive samples, and refuses to release while an explicit loading indicator (`aria-busy`, `role="progressbar"`, skeleton / spinner / shimmer classes) is present. A page that is already rendered pays a single measurement and skips the wait entirely.

- **Readiness reported in the output.** When the gate engages, the frontmatter carries `client_render_wait` (`ready` or `timeout`), `client_render_wait_ms`, `client_render_chars` and, on a timeout, `client_render_blocked_by` naming the selector that was still showing. A short page and a page we gave up on are no longer indistinguishable.

- **Five configuration knobs**: `spaReadinessMode` (`off` / `auto` / `always`, default `auto`), `spaMinContentChars` (200), `spaPollIntervalMs` (150), `spaMaxWaitMs` (6000), `spaStableSamples` (2). The `dashboard` profile ships `always` with a 10 s budget, since a dashboard is a single-page app by definition.

- **`.e2e/e2e-spa.mjs`** — an A/B end-to-end suite, 16 checks. The same client-rendered fixture is extracted with the gate off and on in the same browser, and the control half is *required to fail* to render the late content. A suite whose control passes is not testing the feature.

- **End-to-end tests now run in CI** on every push and pull request, against a real Chrome, alongside the type-check and build.

### Changed

- Character count is no longer part of the release condition, only of the decision to start waiting and of how long stability must hold. The first implementation gated release on the character floor and the new e2e suite caught it: a genuinely short page that had finished rendering could never satisfy the floor, so the gate burned its whole budget and reported a timeout on a page that had been ready for seconds.

[1.3.0]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.3.0

## [1.2.0] - 2026-07-23

### Added

- **Table colspan support.** Cells with `colspan="N"` now expand into N cells in Markdown output (content plus empty padding cells). Fixes misaligned tables on pages with merged header cells, which show up often in API pricing tables and model comparison charts. Capped at 20 to prevent abuse.

### Fixed

- **Blockquotes preserve rich formatting.** Previously, blockquotes were flattened to plain text via `innerText`, losing bold, links, inline code, and nested structure. Now rendered recursively, so `> **Note:** see [link](url)` is preserved instead of becoming `> Note: see link`.

### Performance

- **`renderLiInlineText` no longer clones the DOM subtree.** Replaced `cloneNode(true)` plus `querySelectorAll().forEach(remove)` with a `skipTags` parameter to `renderInlineChildren`. Avoids creating and immediately discarding a full DOM clone for every `<li>`. On pages with hundreds of list items (API reference docs, changelogs), this reduces GC pressure.
- **`innerText` replaced with `textContent` in hot paths.** Table cells, badges, inline text fallback, and detail summaries no longer trigger synchronous layout reflow. `textContent` is O(n) DOM traversal vs `innerText`'s forced layout computation. On pages with large tables (100+ cells), extraction is noticeably faster.

### Internal

- `renderInlineChildren` gains optional `skipTags?: Set<string>` parameter.
- `LI_BLOCK_SKIP` constant: set of 8 block-level tags skipped during LI inline rendering.
- e2e smoke tests extended to 36 checks (+2: blockquote rich formatting, table colspan expansion).

[1.2.0]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.2.0

## [1.1.0] - 2026-07-22

### Added

- **Code block language detection from sibling/parent elements.** `renderCodeBlock` now searches for language labels outside the `<pre>`/`<code>` element. Checks `data-language`/`data-lang` attributes up the DOM chain (code, pre, parent, grandparent), CSS `language-xxx` classes, language label elements matched by CSS selectors (`.lang-label`, `.code-language`, etc.), and single-word sibling text validated against a 130+ entry known-languages set. Covers Docusaurus, Starlight, Shiki, Expressive Code, GitHub Docs, and other modern doc frameworks. Fixes the reported "Shell" label not appearing in Markdown fence info string.
- **Code block title extraction.** Captures titles from `data-title`/`data-filename`/`data-code-title` attributes, `figcaption`, and elements matched by title selectors (`.codeBlockTitle`, `.remark-code-title`, `.code-title`, etc.). Titles appear in the fence info string as `title="..."`, e.g. `` ```json title="config.json: Main configuration" ``. Fixes the reported missing "opencode.json: Chat Completions adapter (fallback)" content.
- **Mermaid diagram detection.** `<pre class="mermaid">` blocks now get `lang=mermaid` in the fence info string.
- **Language inference from filename.** When a code block has a title containing a file extension but no explicit language, the language is inferred (e.g. `config.json` becomes `json`).

### Fixed

- **Shiki line numbers no longer leak into code text.** `extractShiki()` now filters out `.line-number` and `.ln` elements from the collected lines.
- **Deep DOM stack overflow protection.** `renderNode` now returns empty for depth > 120, preventing stack overflow on maliciously or accidentally deep DOM trees.

### Internal

- `extractNearbyMeta(pre)` helper with `normalizeLang()` validation, `KNOWN_LANGS` set, `CODE_TITLE_SELECTORS`, `CODE_LANG_SELECTORS`.
- e2e smoke tests extended to 34 checks (+3: sibling language label, title in fence info, data-language attribute).

[1.1.0]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.1.0

## [1.0.2] - 2026-07-20

### Fixed

- **Tab capture no longer accumulates unbounded wall time on multi-group pages.** Every individual click was already bounded by [`waitForDomToSettle`](page2ai-extension/lib/core/dom.ts:507)'s `tabClickWaitMs` (default 700 ms), but a page with 30+ tab groups times up to 16 buttons each could still stretch tab-phase wall time past a minute on the aggregate, blocking the rest of extraction (dropdowns, main render, quality gate). New cumulative `tabPhaseBudgetMs` (default 60,000 ms) triggers sticky abort via the `state.tabCaptureAborted` flag introduced in 1.0.1 when exceeded. Progress log records exactly how many groups were skipped.
- **Test-harness race fixed.** `.test/real-sites-{retry,test}.mjs` used to poll `chrome.storage.session` on a 1-second interval with a hard deadline. If the extractor finished a few milliseconds before deadline, the `PAGE2AI_RESULT` message reached the SW listener but background's `storage.session.set` had not flushed yet. Harness reported a false timeout (session #8 vLLM regression). Harness now installs an extra SW listener that stamps a per-tab result marker. Polling tightens to 100 ms once the marker is set, and a 5-second grace poll runs if the deadline expires with a marker present.

### Added

- **`perTabHardTimeoutMs` config field** (default 5,000 ms). Defense-in-depth hard timeout around `captureCurrentTabPanel`. Today's implementation is synchronous inside so the timeout is theatre, but it guards against future changes that add async waits (network fetches, additional MutationObserver settles) inside the capture path.
- **`utils.withHardTimeout<T>` helper**. Promise.race pattern that resolves to `null` (or a caller-provided fallback) instead of rejecting on timeout, so callers can treat "no capture" and "timed out" uniformly.

### Internal

- `ExtractorState` gains `tabPhaseStartMs: number | null`.
- e2e smoke still passes 31/31 (frontmatter enrichment + tab capture) with no config overrides. New defaults do not activate on the fixture page.

[1.0.2]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.0.2

## [1.0.1] - 2026-07-20

### Added

- **Rich frontmatter.** Every extraction now includes discovered OpenGraph (`og_title`, `og_description`, `og_image`, `og_type`, `og_site_name`, `og_locale`), Twitter Card (`twitter_card`, `twitter_title`, `twitter_description`, `twitter_image`), `article:*` (`published`, `modified`, `author`, `section`, `tags[]`), `<meta name="author">`, `<meta name="keywords">`, and JSON-LD fallbacks for author/dates as YAML keys. RAG/LLM pipelines that only read frontmatter now see everything. Dedup: keys are omitted when equal to `title`/`description` already present.

### Fixed

- **Tab capture no longer hangs on multi-group SPA pages after URL drift.** The abort flag used to be scoped to a single tab group's inner loop, so the next group re-clicked on the drifted URL and reset the flag. A page with 12 tab groups would run out the 240 s per-page cap. Abort is now sticky on `ExtractorState.tabCaptureAborted` and breaks the outer `for (const g of gs)` loop.

### Internal

- `ExtractorState` gains `tabCaptureAborted: boolean`.
- `buildFrontmatter` uses shared `yq` helper (single-source YAML escape). `findJsonLdField` reads scalar / Person.name / arrays from the JSON-LD graph.
- e2e smoke asserts 14 additional frontmatter fields (total 31/31 checks passing).

[1.0.1]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.0.1

## [1.0.0] - 2026-07-20

Initial public release.

### Added

- **One-click extraction.** Click the toolbar icon or press `Alt+Shift+M`, get the current page as clean Markdown in your clipboard.
- **Profile system.** Auto-detects the site type (docs, marketing, WordPress-marketing, research, dashboard) and adjusts strategy. Manual override in the popup.
- **`llms.txt` short path.** If the site publishes an official `.md` sibling for the page, Page2AI uses it directly (with a fidelity check).
- **Tab / dropdown capture.** Extracts code samples from hidden tabs (Python vs TypeScript vs cURL vs ...) with DOM-position-aware dedup. Captures collapsed `<details>` and dropdown menus.
- **MDX / JSX post-processing.** Mintlify `<Note>`, `<CodeGroup>`, `<Tabs>`, `<AccordionGroup>` become clean Markdown.
- **Quality gate.** Post-extraction check on `<pre>` count vs plain-text baseline. Automatic fallback to a permissive rendering if under-extraction is detected.
- **Structured data appendix.** JSON-LD, OpenGraph, Microdata, and framework state (Next.js `__NEXT_DATA__`, Nuxt, Remix) are hoisted into a machine-readable appendix at the end of the document.
- **PII masking (opt-in).** Email, phone, and SSN-like patterns can be replaced with placeholders.
- **Cached result recovery.** If you close the popup during a long extraction, reopening it restores the finished result from `chrome.storage.session` (badge shows a checkmark).
- **Progress log.** Live per-step progress with 300-entry ring buffer, filtered by tab.
- **Dark mode.** Popup follows `prefers-color-scheme`.

### Security & privacy

- **Minimum permissions**: `activeTab`, `scripting`, `clipboardWrite`, `storage`. No `<all_urls>`, no `host_permissions`, no `tabs` API. Chrome will not warn the user that the extension can read all sites, because it cannot.
- **On-demand injection** via `chrome.scripting.executeScript`. No `content_scripts` registered in the manifest, so the extension runs on zero pages until you act.
- **No network requests** to any server operated by Page2AI or the publisher. See [PRIVACY.md](PRIVACY.md).
- **No remote code.** Everything runs from the bundled extension package.

### Technical

- Manifest V3, service worker background.
- Built with [WXT](https://wxt.dev) 0.20.27 + TypeScript 5.9 (strict).
- Extraction core ported from `Sequential AI Markdown Exporter Rev-032v2` (2024-line DevTools console script, 32 revisions of field iteration) into 13 typed modules (~4300 lines).
- End-to-end verified in real Chrome via puppeteer-core (17 injection-path checks + 11 popup-UX checks).

### Field-tested profiles

Verified against real production pages: uscis.gov (marketing profile), docs.openwebui.com (docs + `llms.txt` short path), docs.x.ai (docs + tab capture), and others.

[1.0.0]: https://github.com/igorsaevets/page2ai-extension/releases/tag/v1.0.0
