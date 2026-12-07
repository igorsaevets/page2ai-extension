#!/usr/bin/env node
// Unit test for yamlString in lib/core/yaml-scalar.ts, the one writer of every frontmatter value (P2A-126). Node 24
// strips the types, so the module is imported as it ships. Three checks:
//  1. each input of scripts/fixtures/yaml-scalar-core-0.4.36.json is written exactly as @page2ai/core 0.4.36 writes it
//     (the fixture holds core's output), so a page gives the same frontmatter values from the browser and the servers;
//  2. every code point, alone and between two letters, gives a JSON string that reads back as the input (a lone
//     surrogate as U+FFFD): the writer uses only escapes that JSON, YAML 1.1 and YAML 1.2 share;
//  3. no character a YAML parser refuses raw or reads as a line break is left raw: the C0 and C1 controls, DEL,
//     U+2028, U+2029, the byte-order mark, U+FFFE, U+FFFF and surrogates.
// The e2e suite .e2e/e2e-frontmatter.mjs parses the extension's real output with a YAML parser.
//
//   node scripts/yaml-scalar.test.mjs
//   YQ_MODULE=<path to another module that exports yamlString> node scripts/yaml-scalar.test.mjs   (another build)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOD = process.env.YQ_MODULE || join(ROOT, 'lib/core/yaml-scalar.ts');
const { yamlString } = await import(pathToFileURL(MOD).href);
const { vectors } = JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/yaml-scalar-core-0.4.36.json'), 'utf8'));

let failed = 0;
let total = 0;
const report = (ok, name, detail = '') => {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};

// 1. core's output, input by input
for (const { why, value, core } of vectors) {
  const got = yamlString(value);
  report(got === core, `as core 0.4.36 writes it: ${why}`, `want ${JSON.stringify(core)}\n      got  ${JSON.stringify(got)}`);
}

// 2 and 3, over every code point
const refusedRaw = (cp) =>
  cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029 || cp === 0xfeff || cp === 0xfffe ||
  cp === 0xffff || (cp >= 0xd800 && cp <= 0xdfff);
const hex = (c) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
const jsonBad = [];
const rawBad = [];
for (let c = 0; c <= 0x10ffff; c++) {
  const ch = c >= 0xd800 && c <= 0xdfff ? String.fromCharCode(c) : String.fromCodePoint(c);
  for (const value of [ch, `a${ch}b`]) {
    const out = yamlString(value);
    let back;
    try {
      back = JSON.parse(out);
    } catch {
      back = undefined;
    }
    if (back !== value.toWellFormed() && jsonBad.at(-1) !== c) jsonBad.push(c);
    let raw = false;
    for (let i = 0; i < out.length; i++) {
      const cp = out.codePointAt(i);
      if (cp > 0xffff) i++;
      if (refusedRaw(cp)) raw = true;
    }
    if (raw && rawBad.at(-1) !== c) rawBad.push(c);
  }
}
report(jsonBad.length === 0, 'every code point reads back through JSON.parse (a lone surrogate as U+FFFD)',
  `${jsonBad.length} code points do not, first ${jsonBad.slice(0, 8).map(hex).join(' ')}`);
report(rawBad.length === 0, 'no code point a YAML parser refuses raw or reads as a line break is left raw',
  `${rawBad.length} code points are, first ${rawBad.slice(0, 8).map(hex).join(' ')}`);

console.log(`${total - failed}/${total} passed (${MOD})`);
process.exit(failed ? 1 : 0);
