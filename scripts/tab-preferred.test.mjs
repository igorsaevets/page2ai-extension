#!/usr/bin/env node
// BL-134 (T419): unit tests for the preferred-language mode helpers in
// lib/core/tab-handler.ts. Tests normalize + footer + fence-language stamp
// (P2A-150). The DOM-dependent computePhase2Order is covered by the rule
// that OS labels and the active button survive every mode, exercised against
// Mintlify/Docusaurus fixtures in the cws smoke run.
//
//   node scripts/tab-preferred.test.mjs

import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { strict as assert } from 'node:assert';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOD = join(ROOT, 'lib/core/tab-lang.ts');
const { normalizeLanguageLabel, stampFenceLanguageIfBlank, buildPreferredFooterLine } =
  await import(pathToFileURL(MOD).href);

let passed = 0;
const it = (name, fn) => {
  try {
    fn();
    passed += 1;
  } catch (e) {
    console.error(`FAIL: ${name}`);
    console.error(e?.stack || e?.message || String(e));
    process.exit(1);
  }
};

// --- normalizeLanguageLabel ---

it('normalizes case and whitespace', () => {
  assert.equal(normalizeLanguageLabel('Python'), 'python');
  assert.equal(normalizeLanguageLabel('  TypeScript  '), 'typescript');
  assert.equal(normalizeLanguageLabel('JavaScript'), 'javascript');
});

it('folds aliases for C# and C++', () => {
  assert.equal(normalizeLanguageLabel('C#'), 'csharp');
  assert.equal(normalizeLanguageLabel('c#'), 'csharp');
  assert.equal(normalizeLanguageLabel('CSharp'), 'csharp');
  assert.equal(normalizeLanguageLabel('C++'), 'cpp');
});

it('folds Node.js and variants to nodejs', () => {
  assert.equal(normalizeLanguageLabel('Node.js'), 'nodejs');
  assert.equal(normalizeLanguageLabel('nodejs'), 'nodejs');
  assert.equal(normalizeLanguageLabel('Node'), 'nodejs');
});

it('folds short aliases (JS/TS/py/rb/rs/golang)', () => {
  assert.equal(normalizeLanguageLabel('JS'), 'javascript');
  assert.equal(normalizeLanguageLabel('TS'), 'typescript');
  assert.equal(normalizeLanguageLabel('py'), 'python');
  assert.equal(normalizeLanguageLabel('rb'), 'ruby');
  assert.equal(normalizeLanguageLabel('rs'), 'rust');
  assert.equal(normalizeLanguageLabel('golang'), 'go');
});

it('keeps curl/cli canonical and case-insensitive', () => {
  assert.equal(normalizeLanguageLabel('cURL'), 'curl');
  assert.equal(normalizeLanguageLabel('CLI'), 'cli');
});

it('returns an empty string for an empty label', () => {
  assert.equal(normalizeLanguageLabel(''), '');
  assert.equal(normalizeLanguageLabel('   '), '');
});

it('returns the cleaned label when no alias matches (never throws)', () => {
  assert.equal(normalizeLanguageLabel('Zig'), 'zig');
  assert.equal(normalizeLanguageLabel('Elixir'), 'elixir');
});

// --- stampFenceLanguageIfBlank (P2A-150) ---

it('stamps the first bare opening fence with the button language', () => {
  const input = '```\nprint("hi")\n```';
  const out = stampFenceLanguageIfBlank(input, 'Python');
  assert.equal(out, '```python\nprint("hi")\n```');
});

it('leaves the closing fence bare (index 2, even)', () => {
  const input = '```\na\n```\n\n```\nb\n```';
  const out = stampFenceLanguageIfBlank(input, 'TypeScript');
  // opens 1 and 3 get the language, closes 2 and 4 stay bare.
  assert.equal(out, '```typescript\na\n```\n\n```typescript\nb\n```');
});

it('leaves fences that already have a language alone', () => {
  const input = '```js\nconsole.log(1)\n```';
  const out = stampFenceLanguageIfBlank(input, 'Python');
  assert.equal(out, '```js\nconsole.log(1)\n```');
});

it('returns the text unchanged when the button has no language', () => {
  const input = '```\nhello\n```';
  const out = stampFenceLanguageIfBlank(input, '');
  assert.equal(out, input);
});

it('returns the text unchanged when the language is not in aliases and normalizes to empty', () => {
  // A purely-symbol label folds to '' and adds no language.
  const input = '```\nhello\n```';
  const out = stampFenceLanguageIfBlank(input, '  ');
  assert.equal(out, input);
});

it('handles the C# alias in a real-world opening fence', () => {
  const input = '```\nConsole.WriteLine("hi");\n```';
  const out = stampFenceLanguageIfBlank(input, 'C#');
  assert.equal(out, '```csharp\nConsole.WriteLine("hi");\n```');
});

it('does NOT rewrite a backtick line that sits inside a ~~~ tilde block (Copilot 2027-01-01)', () => {
  // When a captured sample contains ```, chooseCodeFence switches to ~~~.
  // A naive stamper would see ``` as an opening fence and stamp it, corrupting
  // the sample. We track the delim type, so the inner ``` is left alone.
  const input = '~~~\nSome instructions:\n```\nprint("hi")\n```\nmore text\n~~~';
  const out = stampFenceLanguageIfBlank(input, 'Python');
  assert.equal(out, input);
});

it('stamps a ``` block that sits beside a ~~~ block (Mintlify mixed capture)', () => {
  const input = '~~~\nprose with ```\n~~~\n\n```\nprint("hi")\n```';
  const out = stampFenceLanguageIfBlank(input, 'Python');
  assert.equal(out, '~~~\nprose with ```\n~~~\n\n```python\nprint("hi")\n```');
});

// --- buildPreferredFooterLine ---

it('builds a human-readable footer naming the skipped tabs and the switches', () => {
  const line = buildPreferredFooterLine('Python', ['cURL', 'Go', 'Rust']);
  assert.match(line, /<!-- AI: showing tab "Python"/);
  assert.match(line, /cURL, Go, Rust/);
  assert.match(line, /tabs_preferred_languages/);
  assert.match(line, /tabs_include/);
  assert.match(line, /tabs_mode="all"/);
  assert.ok(line.endsWith('-->'));
});

console.log(`ok ${passed}/${passed} tab-preferred.test.mjs`);
