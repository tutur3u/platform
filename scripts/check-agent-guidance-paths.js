#!/usr/bin/env node

/**
 * Agent guidance may cite only paths that exist. Guidance is every
 * `AGENTS.md` and `CLAUDE.md` outside vendored skill mirrors, plus the
 * Tuturuuu skills under `plugins/tuturuuu/skills`. Tracked and untracked
 * guidance files are both scanned.
 *
 * Checked citations:
 * - inline and reference-style Markdown link targets, resolved against the
 *   citing file (query strings dropped);
 * - `https://github.com/tutur3u/platform/blob|tree/<ref>/<path>` links;
 * - backticked repository paths such as `scripts/ci/x.js` or
 *   `packages/realtime/src/core`, and backticked file-relative paths that
 *   start with `./`, `../`, or a skill's `references/`, `scripts/`, `assets/`.
 *
 * By default, tracked and untracked guidance and targets are read from disk.
 * With --commit, guidance, targets and symlinks come exclusively from Git's
 * tree. Pinned GitHub links can point to paths in locally available commits. Pages that live in the private internal-docs repository pass when
 * `docs-internal/README.md` lists them. Generated, local-only and historical
 * citations pass only through `check-agent-guidance-paths/allowlist.json`,
 * which records a reason for each. Link anchors (`#section`) are not checked.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  existsAtCommit,
  isWorkingTreePathOutside,
  readGitTree,
} = require('./check-changed/committed-tree.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const MAX_GUIDANCE_BYTES = 1024 * 1024;
const PRIVATE_DOCS_INDEX = 'docs-internal/README.md';
const ALLOWLIST = 'scripts/check-agent-guidance-paths/allowlist.json';
const ROOT_GUIDANCE_MIRRORS = new Set([
  '.agent',
  '.agents',
  '.claude',
  '.codex',
  '.continue',
  '.cursor',
  '.gemini',
  '.junie',
  '.opencode',
  '.trae',
  '.windsurf',
  'skills',
]);
const ROOTS =
  /^(?:apps|packages|scripts|plugins|docs-internal|docs|supabase|tests|\.github)\//;
const SKILL_RELATIVE = /^(?:references|scripts|assets|agents)\//;
const PATH_SPAN = /^[A-Za-z0-9_.@()[\]/-]+$/;
const PLACEHOLDER = /[*<>{}$]|\.\.\.(?!\w)|\/\.\.\.|XXXX/;
const SAME_REPO =
  /^https:\/\/github\.com\/tutur3u\/platform\/(?:blob|tree)\/([^/]+)\/(.+)$/;
const HISTORICAL_REF = /^[a-f0-9]{7,64}$/i;

function isAgentInstructionFile(file) {
  return /(?:^|[\\/])(?:AGENTS|CLAUDE)\.md$/.test(file);
}

function isGuidanceFile(file) {
  const normalized = file.replaceAll('\\', '/');
  const directories = normalized.split('/').slice(0, -1);
  if (
    ROOT_GUIDANCE_MIRRORS.has(directories[0]) ||
    directories.includes('node_modules')
  )
    return false;
  if (isAgentInstructionFile(normalized)) return true;
  return /^plugins\/tuturuuu\/skills\/.+\.md$/.test(normalized);
}

function listFiles(rootDir) {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
    .split('\0')
    .filter(Boolean);
}

/** Blanks fenced code blocks, including fences inside Markdown blockquotes. */
function proseLines(text) {
  let fence;
  return text.split(/\r?\n/).map((source) => {
    const prefix = /^(?: {0,3}>[ \t]?)+/.exec(source)?.[0] ?? '';
    const depth = prefix.split('>').length - 1;
    const line = source.slice(prefix.length);
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence && depth < fence.depth) fence = undefined;
    if (!fence) {
      if (!marker || (marker[1][0] === '`' && marker[2].includes('`')))
        return line;
      fence = { depth, char: marker[1][0], length: marker[1].length };
    } else if (
      marker &&
      depth === fence.depth &&
      marker[1][0] === fence.char &&
      marker[1].length >= fence.length &&
      marker[2].trim() === ''
    ) {
      fence = undefined;
    }
    return '';
  });
}

function pairCodeMarkers(runs) {
  const next = new Map();
  const pairs = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const length = runs[i][0].length;
    if (next.has(length)) pairs.set(i, next.get(length));
    next.set(length, i);
  }
  return pairs;
}

function scanParagraph(lines, lineOffset, visitLink, visitCode) {
  const text = lines.join('\n');
  const runs = [...text.matchAll(/`+/g)];
  const pairs = pairCodeMarkers(runs);
  let cursor = 0;
  let line = lineOffset;
  const pieces = [];
  for (let i = 0; i < runs.length; i++) {
    if (!pairs.has(i)) continue;
    const open = runs[i];
    const before = text.slice(cursor, open.index);
    const closeIndex = pairs.get(i);
    const close = runs[closeIndex];
    const end = close.index + close[0].length;
    const span = text.slice(open.index, end);
    line += before.split('\n').length - 1;
    if (!(text[open.index - 1] === '[' && text.startsWith('](', end))) {
      visitCode(
        text.slice(open.index + open[0].length, close.index).trim(),
        line
      );
    }
    line += span.split('\n').length - 1;
    pieces.push(before, span.replace(/[^\n]/g, ' '));
    cursor = end;
    i = closeIndex;
  }
  pieces.push(text.slice(cursor));
  pieces
    .join('')
    .split('\n')
    .forEach((part, index) => {
      for (const target of linkTargets(part))
        visitLink(target, lineOffset + index);
    });
}

function cleanTarget(raw) {
  const target = raw.replace(/^<|>$/g, '').split(/[?#]/, 1)[0];
  try {
    return decodeURI(target).replaceAll('\\', '/');
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return target.replaceAll('\\', '/');
  }
}

function linkTargets(line) {
  const inline =
    /\]\((<[^<>]+>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g;
  const targets = [...line.matchAll(inline)].map((match) => match[1]);
  const reference = /^ {0,3}\[[^\]]+\]:\s*(<[^<>]+>|\S+)/.exec(line);
  if (reference) targets.push(reference[1]);
  return targets;
}

/** Paths starting with scripts/, references/, assets/ or agents/ in a skill
 * name files in that skill. Use a Markdown link with an explicit relative
 * destination to cite a same-named repository path. */
function citations(file, text) {
  const found = [];
  const dir = path.posix.dirname(file);
  const skillDir = file.startsWith('plugins/tuturuuu/skills/')
    ? file.split('/').slice(0, 4).join('/')
    : null;
  const add = (line, cited, resolved, historical) =>
    found.push({
      line,
      cited,
      resolved,
      historical,
    });

  function visitLink(raw, line) {
    const target = cleanTarget(raw);
    const repoPath = SAME_REPO.exec(target);
    if (repoPath) {
      const [url, ref, file] = repoPath;
      add(line, raw, file, HISTORICAL_REF.test(ref) ? { ref, url } : undefined);
      return;
    }
    if (
      !target ||
      PLACEHOLDER.test(target) ||
      /^(?:[a-z][a-z0-9+.-]*:|~|\/)/i.test(target)
    )
      return;
    add(line, raw, `${dir}/${target}`);
  }

  function visitCode(span, line) {
    const value = span.replace(/:\d+(?::\d+)?$/, '').replaceAll('\\', '/');
    if (!PATH_SPAN.test(value) || PLACEHOLDER.test(value)) return;
    if (skillDir && SKILL_RELATIVE.test(value)) {
      add(line, span, `${skillDir}/${value}`);
    } else if (ROOTS.test(value)) {
      add(line, span, value);
    } else if (/^\.\.?\//.test(value)) {
      add(line, span, `${dir}/${value}`);
    }
  }

  const lines = proseLines(text);
  let paragraph = [];
  for (let i = 0; i <= lines.length; i++) {
    const line = lines[i];
    const isolated =
      /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:-+|=+)[ \t]*$)/.test(line ?? '') ||
      /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(
        line ?? ''
      );
    const listStart = /^ {0,3}(?:[-+*]|\d+[.)])[ \t]/.test(line ?? '');
    if ((!line?.trim() || isolated || listStart) && paragraph.length) {
      scanParagraph(paragraph, i - paragraph.length + 1, visitLink, visitCode);
      paragraph = [];
    }
    if (isolated) scanParagraph([line], i + 1, visitLink, visitCode);
    else if (line?.trim()) paragraph.push(line);
  }
  return found.sort((a, b) => a.line - b.line);
}

function privateDocs(readText) {
  const text = readText(PRIVATE_DOCS_INDEX);
  if (text === null) return new Set();
  return new Set(
    [...text.matchAll(/`(docs-internal\/[^`]+)`/g)].map((m) => m[1])
  );
}

function readAllowlist(readText) {
  const text = readText(ALLOWLIST);
  if (text === null) return new Map();
  const entries = JSON.parse(text);
  for (const [cited, reason] of Object.entries(entries)) {
    if (typeof reason !== 'string' || reason.trim().length < 10) {
      throw new Error(`${ALLOWLIST}: ${cited} needs a reason`);
    }
  }
  return new Map(Object.entries(entries));
}

function readWorkingTreeText(rootDir, file) {
  const target = path.join(rootDir, file);
  const tooLarge = () =>
    new Error(
      file + ' exceeds the ' + MAX_GUIDANCE_BYTES + '-byte agent guidance limit'
    );
  let fd;
  try {
    fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (
      ['ENOENT', 'ENOTDIR', 'EISDIR', 'ENXIO', 'ENOTSUP'].includes(error.code)
    )
      return null;
    if (error.code === 'EACCES') {
      // macOS can refuse to open a mode-000 directory. Classify the failed
      // path without opening it again or reading anything from it.
      try {
        if (fs.statSync(target).isDirectory()) return null;
      } catch {
        // If the path cannot be classified, preserve the original open error.
      }
    }
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_GUIDANCE_BYTES) throw tooLarge();

    // Read one extra byte to detect growth after fstat without an unbounded read.
    const bytes = Buffer.allocUnsafe(MAX_GUIDANCE_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = fs.readSync(fd, bytes, size, bytes.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size > MAX_GUIDANCE_BYTES) throw tooLarge();
    return bytes.toString('utf8', 0, size);
  } finally {
    fs.closeSync(fd);
  }
}

function isDirectGuidanceChange({ file, status }) {
  return (
    /^[DRT]/.test(status) ||
    isGuidanceFile(file) ||
    file === PRIVATE_DOCS_INDEX ||
    file === ALLOWLIST ||
    file === 'scripts/check-agent-guidance-paths.js' ||
    file === 'scripts/check-changed/committed-tree.js'
  );
}

function guidanceInputsChanged({ rootDir = ROOT_DIR, commit, changes }) {
  if (changes.some(isDirectGuidanceChange)) return true;
  if (!changes.length) return false;
  const snapshot = commit ? readGitTree(rootDir, commit) : null;
  const paths = new Set(changes.map(({ file }) => file));
  function isSymlink(file) {
    if (snapshot) return snapshot.isSymlink(file);
    try {
      return fs.lstatSync(path.join(rootDir, file)).isSymbolicLink();
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
      throw error;
    }
  }
  if ([...paths].some(isSymlink)) return true;
  const files = [
    ...new Set((snapshot?.files ?? listFiles(rootDir)).filter(isGuidanceFile)),
  ];
  const texts = snapshot
    ? snapshot.readTextFiles(files, { maxBytes: MAX_GUIDANCE_BYTES })
    : files.map((file) => [file, readWorkingTreeText(rootDir, file)]);
  for (const [file, text] of texts) {
    if (text === null) continue;
    for (const target of citations(file, text)) {
      if (target.historical) continue;
      const normalized = path.posix
        .normalize(target.resolved)
        .replace(/\/$/, '');
      if (paths.has(normalized)) return true;
      if (snapshot) {
        let reached = false;
        snapshot.visitPath(target.resolved, (part) => {
          reached ||= paths.has(part);
        });
        if (reached) return true;
      } else {
        try {
          const actual = fs.realpathSync(`${rootDir}/${target.resolved}`);
          if (paths.has(path.relative(rootDir, actual))) return true;
        } catch (error) {
          if (
            error.code !== 'ENOENT' &&
            error.code !== 'ENOTDIR' &&
            error.code !== 'ELOOP'
          )
            throw error;
        }
      }
    }
  }
  return false;
}

function findDeadGuidancePaths({
  rootDir = ROOT_DIR,
  commit,
  snapshot = commit ? readGitTree(rootDir, commit) : null,
  files = snapshot?.files ?? listFiles(rootDir),
  readText = snapshot
    ? (file) => snapshot.readText(file, { maxBytes: MAX_GUIDANCE_BYTES })
    : (file) => readWorkingTreeText(rootDir, file),
  exists = snapshot?.exists ?? ((file) => fs.existsSync(`${rootDir}/${file}`)),
} = {}) {
  const allowedPrivate = privateDocs(readText);
  const allowlist = readAllowlist(readText);
  const dead = [];
  const isOutside =
    snapshot?.isOutside ?? ((file) => isWorkingTreePathOutside(rootDir, file));
  for (const file of [...new Set(files.filter(isGuidanceFile))].sort()) {
    const text = readText(file);
    if (text === null) continue;
    for (const { line, cited, resolved, historical } of citations(file, text)) {
      const target = path.posix.normalize(resolved).replace(/\/$/, '');
      if ((target === '..' || target.startsWith('../')) && isOutside(resolved))
        continue;
      if (allowlist.has(historical?.url ?? target)) continue;
      const found = historical
        ? existsAtCommit(rootDir, historical.ref, target)
        : allowedPrivate.has(target) || exists(resolved.replace(/\/$/, ''));
      if (!found) dead.push({ file, line, cited });
    }
  }
  return dead;
}

function main(args) {
  const commits = [];
  for (let i = 0; i < args.length; i += 2) {
    if (
      args[i] !== '--commit' ||
      !/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(args[i + 1] ?? '')
    )
      throw new Error(
        'Usage: node scripts/check-agent-guidance-paths.js [--commit <sha>]...'
      );
    commits.push(args[i + 1]);
  }
  let failed = false;
  for (const commit of commits.length ? commits : [undefined]) {
    const dead = findDeadGuidancePaths({ commit });
    if (!dead.length) continue;
    failed = true;
    console.error(
      `Agent guidance cites ${dead.length} missing path(s) in ${commit ?? 'the working tree'}. Correct the citations or add a reasoned exception to ${ALLOWLIST}:\n${dead
        .map(({ file, line, cited }) => `  ${file}:${line}  ${cited}`)
        .join('\n')}`
    );
  }
  if (!failed) console.log('Agent guidance cites only existing paths');
  return failed ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  findDeadGuidancePaths,
  guidanceInputsChanged,
  isAgentInstructionFile,
  isDirectGuidanceChange,
  isGuidanceFile,
  pairCodeMarkers,
};
