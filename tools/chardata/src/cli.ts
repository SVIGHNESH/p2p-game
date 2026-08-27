#!/usr/bin/env -S npx tsx
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { lintCharacter, summary } from './lint.ts';

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const strict = args.includes('--strict');
const paths = args.filter((a) => !a.startsWith('--'));
if (paths.length === 0) {
  console.error('usage: chardata [--quiet] [--strict] <file.json | dir>...\n  --strict  treat warnings as errors');
  process.exit(2);
}

const files: string[] = [];
for (const p of paths) {
  const abs = resolve(p);
  if (statSync(abs).isDirectory()) for (const f of readdirSync(abs).sort()) if (f.endsWith('.json')) files.push(join(abs, f));
  else files.push(abs);
}

let errors = 0;
let warns = 0;
for (const file of files) {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`${file}: invalid JSON: ${(e as Error).message}`);
    errors++;
    continue;
  }
  const { character, issues } = lintCharacter(json, basename(file, '.json'));
  if (character && !quiet) console.log(summary(character));
  for (const i of issues) {
    if (i.level === 'error') errors++;
    else warns++;
    console.log(`  ${i.level.toUpperCase().padEnd(5)} ${basename(file)}${i.move ? ' ' + i.move : ''}: ${i.message}`);
  }
}
console.log(`${files.length} file(s), ${errors} error(s), ${warns} warning(s)`);
process.exit(errors > 0 || (strict && warns > 0) ? 1 : 0);
