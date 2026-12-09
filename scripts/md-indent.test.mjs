#!/usr/bin/env node
// Unit test for P2A-026 in lib/core/md-postprocess.ts: the post-processing keeps the indentation the renderer wrote
// (and the spaces after a quote's `>`), so a CommonMark reader still nests a list under its item and keeps a paragraph
// or a table after a block inside the item. Until 1.7.13 the link dedupe turned every indentation into one space and
// the normalizer did the same after `>`. Spaces inside the rest of a line are still collapsed. Each case is an input
// and the exact output. Node 24 strips the types, so the module is imported as it ships.
//
//   node scripts/md-indent.test.mjs
//   PP_MODULE=<path to another md-postprocess.ts> node scripts/md-indent.test.mjs   (run it on another build)
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOD = process.env.PP_MODULE || join(ROOT, 'lib/core/md-postprocess.ts');
const pp = await import(pathToFileURL(MOD).href);

// The fields postProcessMarkdown reads, as the default (marketing) profile sets them.
const CONFIG = {
  dedupeConsecutiveDuplicates: true,
  minConsecutiveDuplicatesToCollapse: 2,
  collapseShortAdjacentLines: true,
  shortLineCollapseMaxChars: 50,
  cleanupPunctuation: true,
  dedupeAdjacentLinks: true,
  suppressRepeatedImages: true,
  suppressRepeatedImageThreshold: 3,
  aggressiveCleanup: false,
  aggressiveCleanupMaxLinkTextLength: 200,
  aggressiveCleanupHtmlTagPattern: /<[a-z]/i,
  compactLinkLabels: false,
  maxLinkLabelChars: 120,
};
const L = (...lines) => lines.join('\n');
const same = (s) => [s, s];
const chain = (s) => pp.postProcessMarkdown(s, CONFIG);
const links = (s) => pp.dedupeAdjacentLinks(s, { dedupeAdjacentLinks: true });
const norm = (s) => pp.normalizeMarkdownPreserveCode(s);
const short = (s) => pp.collapseShortAdjacentLines(s, { collapseShortAdjacentLines: true, shortLineCollapseMaxChars: 50 });
const dups = (s) => pp.dedupeConsecutiveDuplicateLines(s, CONFIG);
const imgs = (s) => pp.suppressRepeatedImages(s, { suppressRepeatedImages: true, suppressRepeatedImageThreshold: 3 });
const blocks = (s) => pp.dedupeRepeatedBlocks(s);

const CASES = [
  // the whole chain on what the renderer writes for list items
  ['chain: a nested list under `- ` keeps three spaces', chain, ...same(L('- Fruit list', '   - Apple', '   - Pear', '- Veg'))],
  ['chain: a nested list under `1. `', chain, ...same(L('1. Install it', '   1. Download', '   2. Unpack', '2. Run it'))],
  ['chain: three levels', chain, ...same(L('- One', '   - Two', '      - Three', '- Back'))],
  ['chain: under `10. ` the content column is four', chain, ...same(L('9. Nine', '10. Ten', '    - Sub a'))],
  ['chain: a paragraph after a code block stays in the item', chain,
    ...same(L('1. Run this:', '   ```', '   npm ci', '   ```', '', '   Then check.', '2. Next'))],
  ['chain: a table after the first line', chain, ...same(L('1. Compare:', '', '   | Plan | Price |', '   | --- | --- |', '   | a | 1 |'))],
  ['chain: a list inside a quote', chain, ...same(L('> - Quoted', '>    - Inner', '> - Quoted two'))],
  ['chain: spaces inside an indented line still collapse', chain, L('- Top', '   - Spaced   text   here'), L('- Top', '   - Spaced text here')],
  // each step
  ['links: indentation kept, a duplicate link on the line removed', links,
    '   - [Docs](https://example.com/d) [Docs](https://example.com/d)', '   - [Docs](https://example.com/d)'],
  ['links: one space of indentation stays one', links, ...same(' - item')],
  ['links: a quote line keeps the spaces after `>`', links, ...same('>    - Inner')],
  ['links: a quote line of spaces becomes `>`', links, '>   ', '>'],
  ['links: trailing spaces still go', links, '   text   ', '   text'],
  ['norm: a quote line keeps the spaces after `>`', norm, ...same('>    - Inner')],
  ['norm: spaces after the lead collapse', norm, '>    a    b', '>    a b'],
  ['norm: a quote line of spaces becomes `>`', norm, '> >   ', '> >'],
  ['norm: text that starts with `>`', norm, '>10   PiB', '>10 PiB'],
  ['short: a joined line keeps the first line\'s indentation', short, L('- Para one.', '', '   short a', '   short b'), L('- Para one.', '', '   short a short b')],
  ['dups: the comment sits in the item, at its content column', dups,
    L('- Menu', '   - Widgets', '   - Widgets', '   - Gadgets'),
    L('- Menu', '   - Widgets', '     <!-- AI: collapsed 1 consecutive duplicate line(s) -->', '   - Gadgets')],
  ['dups: a quote keeps its comment', dups, L('> same line', '> same line'), L('> same line', '> <!-- AI: collapsed 1 consecutive duplicate line(s) -->')],
  ['imgs: the comment keeps the image line\'s indentation', imgs,
    L('- Logos', '   ![](https://e.x/a.png)', '   ![](https://e.x/a.png)', '   ![](https://e.x/a.png)'),
    L('- Logos', '   ![](https://e.x/a.png)', '   <!-- AI: this decorative image repeats 3 times; subsequent occurrences suppressed -->')],
  ['blocks: the comment sits in the first line\'s item', blocks,
    L('- Ticker', '   - Alpha news item', '   - Bravo news item', '   - Charlie news item', '   - Alpha news item', '   - Bravo news item', '   - Charlie news item'),
    L('- Ticker', '   - Alpha news item', '   - Bravo news item', '   - Charlie news item', '     <!-- AI: repeated block (3 lines × 2 times) collapsed -->')],
  // lines the change does not touch
  ['code under a bullet keeps its own spaces', chain, ...same(L('1. Code:', '   ```', '   if x:', '       y()', '   ```'))],
  ['a flat list', chain, ...same(L('- a', '- b'))],
];

let failed = 0;
for (const [name, fn, input, want] of CASES) {
  let got;
  try {
    got = fn(input);
  } catch (e) {
    got = `THREW ${e && e.message}`;
  }
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      input ${JSON.stringify(input)}\n      want  ${JSON.stringify(want)}\n      got   ${JSON.stringify(got)}`}`);
}
console.log(`${CASES.length - failed}/${CASES.length} passed (${MOD})`);
process.exit(failed ? 1 : 0);
