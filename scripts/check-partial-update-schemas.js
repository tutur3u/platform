#!/usr/bin/env node
/**
 * An edit must not write a field its request leaves out. In Zod,
 * `schema.partial()` keeps `.default(...)`, so a one-field edit writes the
 * defaults over the other stored values. This guard follows the schema behind
 * each `.partial(` in apps/ and packages/ and fails when one of its fields
 * still has a default. Use `partialUpdate` from '@tuturuuu/utils/partial-update'.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const SOURCE_FILE = /\.[cm]?tsx?$/;
const EXCLUDED = /\.(?:test|spec|oracle)\.[cm]?tsx?$|\.d\.ts$|\/__tests__\//;
const PARTIAL = /\.\s*partial\s*\(/g;
const PAIRS = { '(': ')', '[': ']', '{': '}' };
const REGEX_BEFORE = /(?:^|[(,=:[!&|?{};+\n]|\breturn)\s*$/;

/** Blanks comments, strings and regular expressions; offsets stay the same. */
function mask(source) {
  let out = '';
  let i = 0;
  const blank = (end) => {
    out += source.slice(i, end).replace(/[^\n]/g, ' ');
    i = end;
  };
  const closing = (quote, start) => {
    let inClass = false;
    for (let j = start; j < source.length; j++) {
      if (source[j] === '\\') j++;
      else if (quote === '/' && source[j] === '[') inClass = true;
      else if (quote === '/' && source[j] === ']') inClass = false;
      else if (source[j] === quote && !inClass) return j + 1;
      else if (source[j] === '\n' && quote !== '`') return j;
    }
    return source.length;
  };
  while (i < source.length) {
    const ch = source[i];
    if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i);
      blank(end === -1 ? source.length : end);
    } else if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      blank(end === -1 ? source.length : end + 2);
    } else if (
      ch === "'" ||
      ch === '"' ||
      ch === '`' ||
      (ch === '/' && REGEX_BEFORE.test(out.slice(-40)))
    ) {
      blank(closing(ch, i + 1));
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function closeOf(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (PAIRS[code[i]]) depth++;
    else if (')]}'.includes(code[i]) && --depth === 0) return i;
  }
  return code.length;
}

/** Splits at `separator` outside every bracket. */
function splitTop(code, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < code.length; i++) {
    if (PAIRS[code[i]]) depth++;
    else if (')]}'.includes(code[i])) depth--;
    else if (code[i] === separator && depth === 0) {
      parts.push(code.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(code.slice(start));
  return parts;
}

/** `a.b(x).c(y)` as [['a'], ['b', 'x'], ['c', 'y']]. */
function chainOf(expression) {
  return splitTop(expression.trim(), '.').map((part) => {
    const open = part.indexOf('(');
    return open === -1
      ? [part.trim()]
      : [
          part.slice(0, open).trim(),
          part.slice(open + 1, closeOf(part, open)).trim(),
        ];
  });
}

/** Where the call chain that ends at `end` starts. */
function chainStart(code, end) {
  let i = end;
  while (i > 0) {
    const ch = code[i - 1];
    if (/[\w$.\s?!]/.test(ch)) {
      // A space between two names ends the chain: `return schema`.
      if (/\s/.test(ch)) {
        const before = code.slice(0, i).trimEnd();
        const next = code.slice(i).trimStart()[0];
        if (next !== '.' && !before.endsWith('.')) break;
      }
      i--;
    } else if (ch === ')' || ch === ']') {
      let depth = 0;
      do {
        i--;
        if (')]}'.includes(code[i])) depth++;
        else if (PAIRS[code[i]]) depth--;
      } while (i > 0 && depth > 0);
    } else break;
  }
  return i;
}

function definitionsOf(code) {
  const found = new Map();
  for (const match of code.matchAll(
    /\bconst\s+([\w$]+)\s*(?::[^=;]+)?=(?![=>])/g
  )) {
    const start = match.index + match[0].length;
    found.set(match[1], splitTop(code.slice(start), ';')[0]);
  }
  return found;
}

const hasDefault = (chain) => chain.some(([name]) => name === 'default');

/** Field name to whether it carries a default, for the fields we can follow. */
function fieldsOf(expression, lookup, seen = new Set()) {
  const chain = chainOf(expression);
  const root = chain[0][0];
  let fields = new Map();
  const resolve = (name) => {
    if (seen.has(name)) return null;
    const definition = lookup(name);
    return definition === undefined ? null : definition;
  };
  const read = (body) => {
    for (const entry of splitTop(body.replace(/^\{|\}$/g, ''), ',')) {
      const text = entry.trim();
      const spread = text.match(/^\.\.\.\s*([\w$]+)(?:\.shape)?$/);
      if (spread) {
        const base = resolve(spread[1]);
        if (base !== null)
          for (const [key, value] of fieldsOf(
            base,
            lookup,
            new Set([...seen, spread[1]])
          ))
            fields.set(key, value);
        continue;
      }
      const [key, ...rest] = splitTop(text, ':');
      if (!key.trim()) continue;
      const value = rest.join(':').trim() || key.trim();
      const parts = chainOf(value);
      const named = parts.length === 1 ? resolve(parts[0][0]) : null;
      fields.set(
        key.trim(),
        hasDefault(parts) || (named !== null && hasDefault(chainOf(named)))
      );
    }
  };
  if (root !== 'z') {
    const base = resolve(root);
    if (base !== null)
      fields = fieldsOf(base, lookup, new Set([...seen, root]));
  }
  for (const [name, argument = ''] of chain) {
    if (/^(?:object|strictObject|looseObject|extend|safeExtend)$/.test(name))
      read(argument);
    if (name === 'omit' || name === 'pick') {
      const keys = new Set(
        splitTop(argument.replace(/^\{|\}$/g, ''), ',').map((key) =>
          key.split(':')[0].trim()
        )
      );
      for (const key of [...fields.keys()])
        if (keys.has(key) === (name === 'omit')) fields.delete(key);
    }
  }
  return fields;
}

/** `sources` maps file to text; names resolve in the file first, then by export. */
function findPartialDefaults(sources) {
  const files = new Map(
    [...sources].map(([file, source]) => {
      const code = mask(source);
      return [file, { code, definitions: definitionsOf(code) }];
    })
  );
  const findings = [];
  for (const [file, { code, definitions }] of files) {
    for (const match of code.matchAll(PARTIAL)) {
      const expression = code.slice(chainStart(code, match.index), match.index);
      const lookup = (name) =>
        definitions.get(name) ??
        [...files.values()]
          .map((other) => other.definitions.get(name))
          .find((definition) => definition?.includes('.default'));
      const defaults = [...fieldsOf(expression, lookup)]
        .filter(([, value]) => value)
        .map(([key]) => key);
      if (defaults.length) {
        const line = code.slice(0, match.index).split('\n').length;
        findings.push(`${file}:${line}: ${defaults.join(', ')}`);
      }
    }
  }
  return findings;
}

function collectPartialDefaults(rootDir = ROOT_DIR) {
  const result = spawnSync(
    'git',
    [
      'grep',
      '-l',
      '-z',
      '--untracked',
      '-E',
      'from \'zod|from "zod|\\.partial\\(',
      '--',
      'apps',
      'packages',
    ],
    { cwd: rootDir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
  if (result.status === 1) return [];
  if (result.status !== 0) {
    throw result.error ?? new Error(result.stderr || 'git grep failed');
  }
  return findPartialDefaults(
    new Map(
      result.stdout
        .split('\0')
        .filter((file) => SOURCE_FILE.test(file) && !EXCLUDED.test(file))
        .map((file) => [
          file,
          fs.readFileSync(path.join(rootDir, file), 'utf8'),
        ])
    )
  );
}

function main() {
  const findings = collectPartialDefaults();
  if (findings.length === 0) return;
  console.error(
    [
      'These .partial() schemas keep field defaults, so an edit of one field would',
      'reset the others. Use partialUpdate from @tuturuuu/utils/partial-update.',
      '',
      ...findings,
    ].join('\n')
  );
  process.exit(1);
}

if (require.main === module) main();

module.exports = { collectPartialDefaults, findPartialDefaults };
