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

const uncomment = (value) => value.replace(/(?:^|\s)#[\s\S]*$/u, '').trim();
const unquote = (value) => value.replace(/^(['"])(.*)\1$/u, '$2');

/** The first sparse-checkout patterns in a job or step, or null without one. */
export function sparsePatterns(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^ +sparse-checkout:/u.test(line));
  if (start === -1) return null;
  const key = 'sparse-checkout:';
  const indent = lines[start].indexOf(key);
  const inline = uncomment(lines[start].slice(indent + key.length));
  const more = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') continue;
    if (/^\s*/u.exec(line)[0].length <= indent) break;
    more.push(line.trim());
  }
  if (/^\|[-+]?$/u.test(inline)) return more;
  // Any other value may start or go on below its key; YAML joins the lines.
  const value = unquote([inline, ...more.map(uncomment)].join(' ').trim());
  return value ? [value] : null;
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

/**
 * Cone matching, the default: whole listed folders, plus the files directly
 * in the root and in every parent folder of a listed one.
 */
export function coneIncludes(patterns, path) {
  const parent = dirname(path);
  if (parent === '.') return true;
  return patterns.some((pattern) => {
    const folder = pattern.replace(/^\//u, '').replace(/\/$/u, '');
    return path.startsWith(`${folder}/`) || folder.startsWith(`${parent}/`);
  });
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

const STEPS = /^ +steps:\s*(?:#.*)?$/u;

/** Splits a job into the texts of its steps, in order, and all other text. */
function jobParts(jobText) {
  const lines = jobText.split('\n');
  const start = lines.findIndex((line) => STEPS.test(line));
  if (start === -1) return { steps: [], rest: jobText };
  const steps = [];
  let dash;
  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end];
    const item = /^ *-(?=\s|$)/u.exec(line)?.[0];
    dash ??= item;
    if (item && item === dash) steps.push([]);
    // Another key of the job, no deeper than the dashes, ends the list.
    else if (dash && /^ *(?=[^\s#])/u.exec(line)?.[0].length < dash.length)
      break;
    steps.at(-1)?.push(line);
  }
  return {
    steps: steps.map((step) => step.join('\n')),
    rest: [...lines.slice(0, start), ...lines.slice(end)].join('\n'),
  };
}

/** The one-line value of a key, or '' without one. */
function option(text, key) {
  const line = new RegExp(`^ *(?:- +)?${key}:(.*)$`, 'mu').exec(text);
  return line ? unquote(uncomment(line[1])) : '';
}

/** A folder relative to the workspace, which is ''. */
function workspaceFolder(value) {
  const folder = normalize(
    value.replace(/^\$\{\{ *github\.workspace *\}\}\/?/u, '')
  ).replace(/\/$/u, '');
  return folder === '.' ? '' : folder;
}

// One `key: value` of a `{ ... }` mapping, after any commas and comments. No
// two alternatives start alike, so the cost stays linear in the text.
const FLOW_PAIR =
  /(?:[\s,]|#.*\n)*(['"]?)([\w-]+)\1\s*:((?:'[^']*'?|"[^"]*"?|\$(?:\{\{[^}]*\}{0,2})?|[^,{}'"$])*)/uy;

/** Rewrites `with: { key: value }` as one line per key. */
function blockWith(step) {
  const open = /^( *(?:- +)?)with:\s*\{/mu.exec(step);
  if (!open) return step;
  const indent = ' '.repeat(open[1].length + 2);
  const lines = [];
  let end = open.index + open[0].length;
  FLOW_PAIR.lastIndex = end;
  for (let pair = FLOW_PAIR.exec(step); pair; pair = FLOW_PAIR.exec(step)) {
    end = FLOW_PAIR.lastIndex;
    const value = pair[3].split('\n').map(uncomment).join(' ').trim();
    lines.push(`${indent}${pair[2]}: ${value}`);
  }
  const rest = step.slice(end).trimStart();
  return `${step.slice(0, open.index)}${lines.join('\n')}\n${rest}`;
}

// A step that runs a script can hold the text of a checkout.
const isCheckout = (step) =>
  /^ *(?:- +)?uses: *['"]?actions\/checkout@/mu.test(step) &&
  !/^ *(?:- +)?run:/mu.test(step);
const SPARSE_KEY = /^[^#\n]*\bsparse-checkout['"]?\s*:/mu;

/** Where a checkout step puts its files and which files those are. */
function checkoutTree(step) {
  const text = blockWith(step);
  const patterns = sparsePatterns(text);
  const cone = option(text, 'sparse-checkout-cone-mode') || 'true';
  const matches = cone.toLowerCase() === 'true' ? coneIncludes : sparseIncludes;
  return {
    conditional: /^ *(?:- +)?if:/mu.test(text),
    folder: workspaceFolder(option(text, 'path')),
    full: patterns === null,
    includes: (file) => patterns === null || matches(patterns, file),
  };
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

/** Files a script needs that its checkout leaves out. */
function scriptGaps(root, script, tree) {
  if (!existsSync(join(root, script))) return [`missing ${script}`];
  const { files, missing } = importClosure(root, script);
  return [
    ...files.filter((file) => !tree?.includes(file)),
    ...missing.map((edge) => `unresolved ${edge}`),
  ];
}

/** The innermost folder with checkouts around a workspace path. */
function checkoutsAround(trees, path) {
  const around = [...trees.keys()]
    .filter((folder) => folder === '' || path.startsWith(`${folder}/`))
    .sort((a, b) => b.length - a.length);
  const folder = around[0] ?? '';
  return { folder, checkouts: trees.get(folder) ?? [] };
}

/**
 * Files the scripts of a sparse job need but do not get: left out of a
 * checkout in the folder the script runs from, or absent from the repository.
 * A job whose sparse checkout cannot be read is a gap too.
 */
export function sparseClosureGaps(root, workflowText) {
  const gaps = new Map();
  const [head] = workflowText.split(/^jobs:/mu);
  for (const [job, text] of workflowJobs(workflowText)) {
    const { steps, rest } = jobParts(text);
    const read = steps.map((step) => ({
      step,
      tree: isCheckout(step) ? checkoutTree(step) : null,
    }));
    if (!read.some(({ tree }) => tree && !tree.full)) {
      if (SPARSE_KEY.test(text)) {
        const file = 'unreadable sparse checkout';
        gaps.set(`${job} ${file}`, { job, entry: 'steps', file });
      }
      continue;
    }
    const key = 'working-directory';
    const defaultFolder = option(rest, key) || option(head, key);
    // By folder, the checkouts that may have filled it last.
    const trees = new Map();
    const judge = (source, from) => {
      for (const entry of scriptEntries(source)) {
        const path = join(from, entry);
        const { folder, checkouts } = checkoutsAround(trees, path);
        const script = folder ? path.slice(folder.length + 1) : path;
        // A full checkout holds every file, even one built there.
        const judged =
          checkouts.length > 0
            ? checkouts.filter((tree) => !tree.full)
            : [undefined];
        for (const tree of judged) {
          for (const file of scriptGaps(root, script, tree)) {
            gaps.set(`${job} ${entry} ${file}`, { job, entry, file });
          }
        }
      }
    };
    for (const { step, tree } of read) {
      if (!tree) {
        judge(step, workspaceFolder(option(step, key) || defaultFolder));
        continue;
      }
      // A later sparse checkout replaces those in its folder, unless an `if:`
      // can skip it. A full one does not: git can keep the sparse patterns of
      // a non-cone checkout.
      const earlier = trees.get(tree.folder) ?? [];
      if (tree.full && earlier.length > 0) continue;
      trees.set(tree.folder, tree.conditional ? [...earlier, tree] : [tree]);
    }
    // Job keys such as `env:` can name a script that any step runs.
    judge(rest, workspaceFolder(defaultFolder));
  }
  return [...gaps.values()];
}
