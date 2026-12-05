// Tables built without <table> (P2A-123). A person reads these as tables; the walk printed them one cell per line,
// the header row as a `#` heading and the row numbers as step markers (spinorama.org, 2026-12-04):
//
//  - ARIA tables: role="table" | "grid" | "treegrid" with rows role="row" and cells role="cell" | "gridcell" |
//    "columnheader" | "rowheader". The roles say what the parts are.
//  - A CSS grid whose items are the cells (spinorama.org scores.html: Bulma `fixed-grid` > `grid` > `cell`).
//  - A stack of rows whose cells sit side by side at the same column edges: flex rows (Bulma `columns` > `column`,
//    spinorama.org headphone_scores.html), CSS table rows, floats. A wrapper with one child is looked through, and a
//    group of rows (where <thead> or <tbody> would be) is opened.
//
// The two layout shapes carry no roles, so they become a table only when a reader would see one: three rows or more,
// two columns or more, every cell's left edge on a column edge that half the rows share (5% of cells may miss), no
// text outside the cells, cells short and flat (no heading, list, table, code block, quote, form field, media or
// picture bigger than an icon), text in two columns or more, and a first row that is a header: bold where the rows
// below are not, or text only above a column of numbers. Card grids, link grids, feature rows, forms and page layouts
// fail one of these and render as before.

import { getCachedComputedStyle } from './dom';

export type DivTableCell = { els: Element[]; span: number };
export type DivTable = {
  kind: 'aria' | 'css-grid' | 'rows';
  rows: DivTableCell[][];
  columns: number;
  header: boolean;
};

type Box = { el: Element; l: number; r: number; t: number; b: number };

const EDGE = 4; // px: two edges closer than this are one column edge
const MIN_ROWS = 3;
const MIN_COLS = 2;
const MAX_CELLS = 20000;
const ARIA_TABLE = '[role="table"],[role="grid"],[role="treegrid"]';
const ARIA_CELL = '[role="cell"],[role="gridcell"],[role="columnheader"],[role="rowheader"]';
const COMPLEX_CELL =
  'h1,h2,h3,h4,h5,h6,[role="heading"],ul,ol,dl,table,pre,blockquote,form,select,textarea,video,audio,iframe,' +
  'canvas,figure,input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])';
const NUMBER_RE = /^[-+−]?[$€£¥]?\s?\d[\d.,\s]*(?:%|[A-Za-z]{1,4})?$/;

// Element types that can hold a layout table. <main>, <header>, <footer> and <nav> carry region markers and stay walked.
const CANDIDATE_TAGS = new Set(['DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'UL', 'OL']);

export const mayBeDivTable = (el: Element): boolean => {
  if (el.tagName === 'TABLE' || el.shadowRoot) return false;
  const role = el.getAttribute('role');
  if (role === 'table' || role === 'grid' || role === 'treegrid') return true;
  return el.childElementCount >= 2 && (CANDIDATE_TAGS.has(el.tagName) || el.tagName.includes('-'));
};

const shown = (el: Element): boolean => {
  const s = getCachedComputedStyle(el);
  return s.display !== 'none' && s.visibility !== 'hidden';
};

const hasOwnText = (el: Element): boolean => {
  for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE && /\S/.test(n.textContent || '')) return true;
  return false;
};

const toBox = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { el, l: r.left, r: r.right, t: r.top, b: r.bottom };
};

// The boxes a container lays out, in document order: element children in the flow, `display: contents` ones replaced
// by their own children. Out-of-flow (absolute, fixed), hidden and empty boxes are not cells.
const boxes = (el: Element, out: Box[] = [], depth = 0): Box[] => {
  for (const c of el.children) {
    if (out.length > MAX_CELLS) break;
    const s = getCachedComputedStyle(c);
    if (s.display === 'contents' && depth < 3) {
      if (hasOwnText(c)) out.push({ el: c, l: NaN, r: NaN, t: NaN, b: NaN });
      else boxes(c, out, depth + 1);
      continue;
    }
    if (s.display === 'none' || s.visibility === 'hidden' || s.position === 'absolute' || s.position === 'fixed') continue;
    const b = toBox(c);
    if (b.r - b.l < 1 || b.b - b.t < 1) continue;
    out.push(b);
  }
  return out;
};

// A row: a box whose children (two or more) sit side by side on one line, with no text of its own between them.
// A box with one child is looked through, up to four levels (Bulma: a grid `cell` holding a `columns` row).
const asRow = (el: Element): Box[] | null => {
  let cur = el;
  for (let i = 0; i < 4; i++) {
    if (hasOwnText(cur)) return null;
    const kids = boxes(cur);
    if (kids.length === 1) {
      cur = kids[0]!.el;
      continue;
    }
    if (kids.length < MIN_COLS || kids.some((k) => Number.isNaN(k.l))) return null;
    for (let j = 0; j < kids.length; j++) {
      const k = kids[j]!;
      if (getCachedComputedStyle(k.el).display === 'inline') return null;
      if (j && k.l < kids[j - 1]!.r - EDGE) return null;
    }
    let top = -Infinity;
    let bottom = Infinity;
    for (const k of kids) {
      top = Math.max(top, k.t);
      bottom = Math.min(bottom, k.b);
    }
    return top < bottom ? kids : null;
  }
  return null;
};

// Rows of a stack: each child is a row, or a group whose children are all rows.
const stackedRows = (el: Element): Box[][] | null => {
  const kids = boxes(el);
  if (kids.length < 2 || kids.some((k) => Number.isNaN(k.l))) return null;
  const rows: Box[][] = [];
  for (const k of kids) {
    const r = asRow(k.el);
    if (r) {
      rows.push(r);
      continue;
    }
    if (hasOwnText(k.el)) return null;
    const sub = boxes(k.el);
    if (sub.length < 2) return null;
    for (const s of sub) {
      const rr = Number.isNaN(s.l) ? null : asRow(s.el);
      if (!rr) return null;
      rows.push(rr);
    }
  }
  return rows.length >= MIN_ROWS ? rows : null;
};

// Rows of a CSS grid: its items grouped by the band they share (a new row starts below the lowest box so far).
const gridRows = (cells: Box[]): Box[][] => {
  const sorted = [...cells].sort((a, b) => a.t - b.t || a.l - b.l);
  const rows: Box[][] = [];
  let cur: Box[] = [];
  let bottom = -Infinity;
  for (const c of sorted) {
    if (cur.length && c.t >= bottom - EDGE) {
      rows.push(cur);
      cur = [];
      bottom = -Infinity;
    }
    cur.push(c);
    bottom = Math.max(bottom, c.b);
  }
  if (cur.length) rows.push(cur);
  return rows.map((r) => r.sort((a, b) => a.l - b.l));
};

// Column edges are the left edges that half the rows share. Each cell takes the slot of its edge and spans the edges
// it covers; a cell off every edge joins the slot to its left (at most 5% of cells may), else this is no table.
const toSlots = (rows: Box[][]): { rows: DivTableCell[][]; columns: number } | null => {
  const lefts: { x: number; row: number }[] = [];
  rows.forEach((r, i) => r.forEach((c) => lefts.push({ x: c.l, row: i })));
  lefts.sort((a, b) => a.x - b.x);
  const clusters: { x: number; rows: Set<number> }[] = [];
  for (const p of lefts) {
    const last = clusters[clusters.length - 1];
    if (last && p.x - last.x <= EDGE) last.rows.add(p.row);
    else clusters.push({ x: p.x, rows: new Set([p.row]) });
  }
  const edges = clusters.filter((c) => c.rows.size * 2 >= rows.length).map((c) => c.x);
  if (edges.length < MIN_COLS) return null;
  const slotOf = (x: number): { slot: number; on: boolean } => {
    let slot = -1;
    for (let i = 0; i < edges.length && edges[i]! <= x + EDGE; i++) slot = i;
    return { slot, on: slot >= 0 && Math.abs(edges[slot]! - x) <= EDGE };
  };
  let off = 0;
  let total = 0;
  const out: DivTableCell[][] = [];
  for (const r of rows) {
    const row: DivTableCell[] = [];
    let next = 0;
    for (const c of r) {
      total++;
      const { slot, on } = slotOf(c.l);
      if (!on) off++;
      if (slot < 0) return null;
      let span = 0;
      for (let i = slot; i < edges.length && edges[i]! < c.r - EDGE; i++) span++;
      span = Math.max(1, span);
      if (slot < next && row.length) {
        // Two boxes in one slot: one cell with both.
        const prev = row[row.length - 1]!;
        prev.els.push(c.el);
        continue;
      }
      while (next < slot) {
        row.push({ els: [], span: 1 });
        next++;
      }
      row.push({ els: [c.el], span });
      next = slot + span;
    }
    out.push(row);
  }
  if (off > total * 0.05) return null;
  return { rows: out, columns: edges.length };
};

const textCache = new WeakMap<DivTableCell, string>();
const cellText = (c: DivTableCell): string => {
  let t = textCache.get(c);
  if (t === undefined) {
    t = c.els.map((e) => ((e as HTMLElement).innerText || e.textContent || '').trim()).join(' ').trim();
    textCache.set(c, t);
  }
  return t;
};

const isComplexCell = (c: DivTableCell): boolean => {
  for (const e of c.els) {
    if (e.matches(COMPLEX_CELL) || e.querySelector(COMPLEX_CELL)) return true;
    if (e.querySelectorAll('p').length > 2) return true;
    for (const m of e.querySelectorAll('img, svg, picture')) {
      const r = m.getBoundingClientRect();
      if (r.width > 64 && r.height > 64) return true;
    }
  }
  return cellText(c).length > 300;
};

const firstTextWeight = (c: DivTableCell): number => {
  for (const e of c.els) {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!/\S/.test(n.textContent || '') || !n.parentElement) continue;
      const fw = getCachedComputedStyle(n.parentElement).fontWeight;
      return fw === 'bold' || fw === 'bolder' ? 700 : parseInt(fw, 10) || 400;
    }
  }
  return 0;
};

const isNumberLike = (t: string): boolean => NUMBER_RE.test((t.split('\n')[0] || '').trim());

// The checks that make a layout a table to a reader (see the top of this file).
const looksTabular = (rows: DivTableCell[][], columns: number): boolean => {
  if (rows.length < MIN_ROWS || columns < MIN_COLS) return false;
  const filled = rows.flat().filter((c) => c.els.length);
  if (!filled.length) return false;
  if (filled.filter(isComplexCell).length > filled.length * 0.15) return false;
  const data = rows.slice(1);
  // Text in two columns or more, in at least half the rows below the first.
  const slotTexts: string[][] = Array.from({ length: columns }, () => []);
  for (const r of data) {
    let s = 0;
    for (const c of r) {
      if (s < columns) slotTexts[s]!.push(cellText(c));
      s += c.span;
    }
  }
  const textColumns = slotTexts.filter((col) => col.filter(Boolean).length * 2 >= data.length).length;
  if (textColumns < 2) return false;
  // A header row: bold above rows that are not, or text only above a column of numbers.
  const head = rows[0]!.filter((c) => cellText(c));
  if (head.length < 2) return false;
  const bold = (cs: DivTableCell[]) => cs.filter((c) => firstTextWeight(c) >= 600).length;
  const below = rows.slice(1).flat().filter((c) => cellText(c));
  if (bold(head) >= head.length * 0.6 && bold(below) <= below.length * 0.5) return true;
  const headPlain = head.every((c) => !isNumberLike(cellText(c)) && !c.els.some((e) => e.matches('a[href]') || e.querySelector('a[href]')));
  const numericColumn = slotTexts.some((col) => {
    const t = col.filter(Boolean);
    return t.length * 2 >= data.length && t.filter(isNumberLike).length >= t.length * 0.7;
  });
  return headPlain && numericColumn;
};

const ariaTable = (el: Element): DivTable | null => {
  const rowEls = [...el.querySelectorAll('[role="row"]')].filter((r) => r.closest(ARIA_TABLE) === el && shown(r));
  if (!rowEls.length) return null;
  // Rows split across containers (pinned columns) share an aria-rowindex.
  const groups = new Map<string, Element[]>();
  rowEls.forEach((r, i) => {
    const k = r.getAttribute('aria-rowindex') || `#${i}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  });
  const rows: DivTableCell[][] = [];
  const headerFlags: boolean[] = [];
  for (const g of groups.values()) {
    let cells = g.flatMap((r) =>
      [...r.querySelectorAll(ARIA_CELL)].filter((c) => c.closest('[role="row"]') === r && shown(c)),
    );
    if (cells.length && cells.every((c) => c.hasAttribute('aria-colindex'))) {
      cells = [...cells].sort(
        (a, b) => Number(a.getAttribute('aria-colindex')) - Number(b.getAttribute('aria-colindex')),
      );
    }
    if (!cells.length) continue;
    rows.push(
      cells.map((c) => ({
        els: [c],
        span: Math.min(Math.max(parseInt(c.getAttribute('aria-colspan') || '1', 10) || 1, 1), 20),
      })),
    );
    headerFlags.push(cells.every((c) => c.getAttribute('role') === 'columnheader'));
  }
  if (!rows.length) return null;
  const columns = Math.max(...rows.map((r) => r.reduce((n, c) => n + c.span, 0)));
  if (columns < MIN_COLS || !rows.some((r) => r.some((c) => cellText(c)))) return null;
  return { kind: 'aria', rows, columns, header: headerFlags[0] === true };
};

export const detectDivTable = (el: Element): DivTable | null => {
  const role = el.getAttribute('role');
  if (role === 'table' || role === 'grid' || role === 'treegrid') return ariaTable(el);
  if (hasOwnText(el)) return null;
  const s = getCachedComputedStyle(el);
  if (s.direction === 'rtl') return null;
  if (s.display === 'grid' || s.display === 'inline-grid') {
    const cells = boxes(el);
    // Text in a `display: contents` child sits outside every cell; too many cells would make the walk slow.
    if (cells.length > MAX_CELLS || cells.some((c) => Number.isNaN(c.l))) return null;
    const rows = cells.length >= MIN_ROWS * MIN_COLS ? gridRows(cells) : [];
    // A grid whose every row is one cell is a stack of rows (spinorama.org headphones: each cell holds a flex row).
    if (rows.some((r) => r.length > 1)) {
      const t = toSlots(rows);
      return t && looksTabular(t.rows, t.columns)
        ? { kind: 'css-grid', rows: t.rows, columns: t.columns, header: true }
        : null;
    }
  }
  const stacked = stackedRows(el);
  if (!stacked) return null;
  const t = toSlots(stacked);
  return t && looksTabular(t.rows, t.columns) ? { kind: 'rows', rows: t.rows, columns: t.columns, header: true } : null;
};
