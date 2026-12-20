// Resolves the repository files a sparse-checkout job needs: every script the
// job runs with node or bun, plus the relative imports those scripts reach.
// A sparse checkout that omits one of them fails at module load in the
// protected job, after the trigger has already been spent.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const IMPORT_SPECIFIERS = [
  /\b(?:import|export)\s(?!type\s)[^'";]*?\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/gu,
  /\bimport\s*['"](\.{1,2}\/[^'"]+)['"]/gu,
  /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/gu,
  /\brequire\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/gu,
];
// scriptEntries reads a job one whitespace-separated token at a time, so its
// cost is linear in the job text. One regular expression over the whole text
// backtracked on long flag runs (CodeQL js/redos).
// A command word ends its token and follows a non-word character, as the
// old pattern's \b allowed, so `"node`, `$(node` and `a.js&&node` all start one.
const COMMAND = /(?:^|\W)(node|bun)$/u;
// The old flag shape, `--` included. Matched against one token, its two
// readings of a leading dash cost a constant amount.
const FLAG = /^--?[\w-]+(?:=\S+)?$/u;
const SCRIPT_PATH =
  /^(?:\.\/)?((?:scripts|\.github|apps|packages)\/[\w./-]+\.(?:mjs|cjs|js|ts))\b/u;

/** Parses one job's non-cone sparse-checkout patterns, or null without one. */
export function sparsePatterns(jobText) {
  const lines = jobText.split('\n');
  const start = lines.findIndex((line) =>
    /^\s+sparse-checkout: \|\s*$/u.test(line)
  );
  if (start === -1) return null;
  const indent = /^\s*/u.exec(lines[start])[0].length;
  const patterns = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') continue;
    if (/^\s*/u.exec(line)[0].length <= indent) break;
    patterns.push(line.trim());
  }
  return patterns;
}

function patternRegex(pattern) {
  const anchored = pattern.includes('/') && !pattern.endsWith('/');
  const body = pattern
    .replace(/^\//u, '')
    .replace(/\/$/u, '')
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&'))
    .join('[^/]*');
  const prefix = anchored || pattern.startsWith('/') ? '^' : '(?:^|/)';
  return new RegExp(`${prefix}${body}(?:/|$)`, 'u');
}

/** Non-cone sparse matching: the last matching pattern wins, `!` excludes. */
export function sparseIncludes(patterns, path) {
  let included = false;
  for (const raw of patterns) {
    const negated = raw.startsWith('!');
    const pattern = negated ? raw.slice(1) : raw;
    if (patternRegex(pattern).test(path)) included = !negated;
  }
  return included;
}

/** Splits a workflow into its jobs, keyed by job id. */
export function workflowJobs(text) {
  const jobs = text.split(/^jobs:\s*$/mu)[1] ?? '';
  const out = new Map();
  for (const block of jobs.split(/^(?= {2}[\w-]+:\s*$)/mu)) {
    const id = /^ {2}([\w-]+):\s*$/mu.exec(block)?.[1];
    if (id) out.set(id, block);
  }
  return out;
}

/**
 * Repository-relative scripts a job runs with node or bun: the first operand
 * after `node`, `bun` or `bun run` and any flags, `--` included.
 */
export function scriptEntries(jobText) {
  const entries = new Set();
  // idle, bun (may still take `run`), or flags.
  let state = 'idle';
  for (const token of jobText.split(/\s+/u)) {
    if (state !== 'idle') {
      const path = SCRIPT_PATH.exec(token);
      if (path) {
        entries.add(path[1]);
        state = 'idle';
      } else if (state === 'bun' && token === 'run') {
        state = 'flags';
        continue;
      } else if (FLAG.test(token)) {
        // A flag value can end in the next command: --eval=0&&bun.
        state = COMMAND.exec(token)?.[1] === 'bun' ? 'bun' : 'flags';
        continue;
      } else {
        state = 'idle';
      }
    }
    const command = COMMAND.exec(token);
    if (command) state = command[1] === 'bun' ? 'bun' : 'flags';
  }
  return [...entries];
}

function resolveSpecifier(root, from, specifier) {
  const base = normalize(join(dirname(from), specifier));
  const candidates = [
    base,
    base.replace(/\.js$/u, '.ts'),
    ...['.ts', '.mjs', '.js', '.cjs'].map((ext) => `${base}${ext}`),
    ...['index.ts', 'index.mjs', 'index.js'].map((name) => join(base, name)),
  ];
  return candidates.find((candidate) => {
    const absolute = join(root, candidate);
    return existsSync(absolute) && statSync(absolute).isFile();
  });
}

/** Every repository file the entry reaches through relative imports. */
export function importClosure(root, entry) {
  const seen = new Set();
  const missing = [];
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(join(root, file), 'utf8');
    for (const pattern of IMPORT_SPECIFIERS) {
      for (const [, specifier] of source.matchAll(pattern)) {
        const target = resolveSpecifier(root, file, specifier);
        if (target) pending.push(target);
        else missing.push(`${file} -> ${specifier}`);
      }
    }
  }
  return { files: [...seen].sort(), missing };
}

/** Closure files a sparse job reaches but does not check out. */
export function sparseClosureGaps(root, workflowText) {
  const gaps = [];
  for (const [job, text] of workflowJobs(workflowText)) {
    const patterns = sparsePatterns(text);
    if (!patterns) continue;
    for (const entry of scriptEntries(text)) {
      if (!existsSync(join(root, entry))) continue;
      const { files, missing } = importClosure(root, entry);
      for (const file of files) {
        if (!sparseIncludes(patterns, file)) gaps.push({ job, entry, file });
      }
      for (const edge of missing) {
        gaps.push({ job, entry, file: `unresolved ${edge}` });
      }
    }
  }
  return gaps;
}
