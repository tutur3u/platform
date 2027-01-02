// Reads the files of a pull request with Git, compares the protected ones under
// the rules of main and lists every changed file. It never runs them.
//
// For a reader, in a clean checkout of main:
//   node scripts/ci/queue-workflow-proof.mjs <pull request> <head> <reader>
// prints the list, its fingerprint and the command that starts the run.
// queue-workflow-proof.yaml computes the list again on main and is green only
// for the same fingerprint.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compare, PRODUCT, READ } from './queue-workflow-rules.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[a-f0-9]{40}$/u;
const PULL = /^[1-9]\d{0,8}$/u;
const MAX_FILES = 1000;
const MAX_DIFF = 300 * 1024;
// GitHub drops a longer summary and keeps the run green.
const MAX_SUMMARY = 1000 * 1000;

const READER = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,59}$/u;

// The groups only order the list. Every changed file is in one of them.
const DOCUMENTATION = /^(?:apps\/docs|docs|docs-internal)\/.*\.mdx?$/u;
const LIKELY = [
  /^(?:\.github|scripts|patches)\//u,
  /^[^/]+$/u,
  /(?:^|\/)(?:package|turbo|tsconfig[^/]*)\.json$/u,
  /(?:^|\/)(?:bunfig\.toml|\.npmrc)$/u,
  /(?:^|\/)(?:vite|vitest|jest|next|playwright)[^/]*\.[cm]?[jt]s$/u,
  /(?:^|\/)type-check\.[cm]?js$/u,
];

// Ruby is part of GitHub's runner image.
export const parse = (text) =>
  JSON.parse(
    execFileSync(
      'ruby',
      [fileURLToPath(new URL('./queue-workflow-yaml.rb', import.meta.url))],
      { input: text, encoding: 'utf8', timeout: 20_000 }
    )
  );

/** The exact contents of the given paths at one commit, as blob ids. */
export function contents(git, commit, paths) {
  const ids = new Map();
  for (const row of git(['ls-tree', '-z', commit, '--', ...paths]).split(
    '\0'
  )) {
    if (!row) continue;
    const [meta, path] = row.split('\t');
    const [mode, type, id] = meta.split(' ');
    if (mode !== '100644' || type !== 'blob')
      throw new Error(`${path} is not a regular file`);
    ids.set(path, id);
  }
  return Object.fromEntries(paths.map((path) => [path, ids.get(path) ?? null]));
}

/**
 * All changed files. A renamed one appears as deleted and as added. Neither the
 * command nor the order depends on the Git settings of a reader.
 */
export function changedFiles(git, from, to) {
  const parts = git([
    'diff-tree',
    '-r',
    '--raw',
    '--no-renames',
    '--ignore-submodules=none',
    '--no-abbrev',
    '-z',
    from,
    to,
  ]).split('\0');
  const side = (mode, id) => {
    if (/^0+$/u.test(mode)) return 'none';
    return mode === '100644' ? id : `${id} (${mode})`;
  };
  const rows = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, mode, old, next] = parts[i].slice(1).split(' ');
    rows.push({
      path: parts[i + 1],
      old: side(oldMode, old),
      next: side(mode, next),
    });
  }
  return rows.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** One value for everything in a commit that the checks can execute. */
function executed(git, commit) {
  const hash = createHash('sha256');
  for (const row of git(['ls-tree', '-r', '-z', '--full-tree', commit]).split(
    '\0'
  ))
    if (!PRODUCT.test(row.slice(row.indexOf('\t') + 1)))
      hash.update(`${row}\0`);
  return hash.digest('hex');
}

export function prove({ git, base, head }) {
  const fork = git(['merge-base', base, head]).trim();
  const files = changedFiles(git, fork, head);
  const result = {
    files,
    moved: [],
    changed: [],
    problems: [],
    notices: [],
    diff: '',
  };
  const refuse = (problem) => ({ ...result, problems: [problem] });
  if (files.length > MAX_FILES)
    return refuse(
      `Split the pull request. It changes more than ${MAX_FILES} files`
    );
  // Main may not have changed a listed file or one that the rules read. Git
  // would combine both changes into contents that nobody has read.
  const listed = new Set([...READ, ...files.map(({ path }) => path)]);
  const drift = changedFiles(git, fork, base);
  const stale = drift.filter(({ path }) => listed.has(path));
  if (stale.length)
    return refuse(
      `Rebase onto main first. Main has changed ${stale.map(({ path }) => path).join(', ')}`
    );
  result.moved = drift.filter(({ path }) => !PRODUCT.test(path));
  if (result.moved.length > MAX_FILES)
    return refuse(
      `Rebase onto main first. Main has changed more than ${MAX_FILES} files that the checks can execute`
    );

  const texts = (commit) =>
    Object.fromEntries(
      Object.entries(contents(git, commit, READ)).map(([path, id]) => [
        path,
        id === null ? null : git(['cat-file', 'blob', id]),
      ])
    );
  Object.assign(result, compare(texts(head), texts(base), parse));
  if (result.changed.length)
    result.diff = git([
      'diff',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      fork,
      head,
      '--',
      ...result.changed,
    ]);
  if (Buffer.byteLength(result.diff) > MAX_DIFF) {
    result.diff = '';
    return refuse(
      'Split the pull request. The change of the protected files is too long to read'
    );
  }
  // A reading holds for these changes on top of a main that executes the same.
  result.fingerprint = createHash('sha256')
    .update(JSON.stringify([executed(git, base), files, result.notices]))
    .digest('hex');
  return result;
}

// Text from the pull request stays text: no Markdown, HTML, mentions, links,
// control characters or commands to the runner.
const plain = (text) =>
  text.replace(/[\p{C}\p{Z}]+/gu, ' ').replaceAll('##[', '## [');
const escape = (text) => plain(text).replace(/[!-/:-@[-`{-~]/gu, '\\$&');

/** The list. `escaped` is for Markdown, without it the list is for a terminal. */
export function summary({ base, head, pull, reader, result, escaped = true }) {
  const { changed, problems, notices, files, moved, diff } = result;
  const text = escaped ? escape : plain;
  const section = (title, rows) =>
    rows.length
      ? ['', `### ${title}`, '', ...rows.map((row) => `- ${text(row)}`)]
      : [];
  const groups = { first: [], docs: [], others: [] };
  for (const { path, old, next } of files) {
    const isProtected = changed.includes(path);
    const likely = LIKELY.some((pattern) => pattern.test(path));
    const group = DOCUMENTATION.test(path) ? 'docs' : 'others';
    groups[isProtected || likely ? 'first' : group].push(
      `${isProtected ? 'PROTECTED ' : ''}${path}: ${old} -> ${next}`
    );
  }
  // Direction marks and other invisible characters would hide a change.
  const shown = diff.replace(/[^\P{C}\n\t]/gu, '?');
  const ticks = (shown.match(/`+/gu) ?? []).map((run) => run.length + 1);
  const fence = '`'.repeat(Math.max(3, ...ticks));
  const confirmed = reader && !problems.length;
  return [
    `## ${problems.length ? 'Refused' : confirmed ? 'Passed' : 'To read'}${pull ? `: #${pull}` : ''}`,
    '',
    `Commit ${head}, compared with main at ${base}.`,
    '',
    problems.length
      ? 'This change does not pass.'
      : 'The definitions of the verdicts are at least as strict as on main, under the rules in `scripts/ci/queue-workflow-rules.mjs`. The rules do not judge what any file below does.',
    ...section('Refused because', problems),
    ...section('Points that no rule judges', notices),
    ...section(
      'Changed files that can change what the checks run, old and new contents',
      groups.first
    ),
    ...section('All other changed files', groups.others),
    ...section('Changed documentation pages', groups.docs),
    ...section(
      'Changed on main since this branch started, in what the checks can execute',
      moved.map(({ path, old, next }) => `${path}: ${old} -> ${next}`)
    ),
    ...(shown
      ? [
          '',
          '### Complete change of the protected files',
          '',
          `${fence}diff`,
          shown.trimEnd(),
          fence,
        ]
      : []),
    ...(confirmed
      ? [
          '',
          '### Confirmed reading',
          '',
          `Reader: ${text(reader)}. Fingerprint: ${result.fingerprint}.`,
          '',
          'Whoever started this run confirmed a reading of exactly this list. The run does not show who read it.',
        ]
      : []),
    '',
  ].join('\n');
}

// For a reader. The rules and the files of main come from this checkout.
function show(git, [pull = '', head = '', reader = '', ...rest]) {
  if (
    !PULL.test(pull) ||
    !SHA.test(head) ||
    !READER.test(reader) ||
    rest.length
  )
    throw new Error(
      'Usage: node scripts/ci/queue-workflow-proof.mjs <pull request> <full head commit> "<reader>"'
    );
  if (git(['status', '--porcelain', '--', 'scripts/ci']).trim())
    throw new Error('Use a clean checkout of main');
  const base = git(['rev-parse', 'HEAD']).trim();
  git(['fetch', '--quiet', '--no-tags', 'origin', head]);
  const result = prove({ git, base, head });
  console.log(summary({ base, head, pull, result, escaped: false }));
  if (result.problems.length) {
    process.exitCode = 1;
    return;
  }
  const fork = git(['merge-base', base, head]).trim();
  console.log(
    `Read the change of every listed file: git diff --no-renames ${fork} ${head}`
  );
  if (result.moved.length)
    console.log(
      `Read how it works with what main has changed: git diff --no-renames ${fork} ${base}`
    );
  console.log(`Fingerprint: ${result.fingerprint}

Only after a YES of ${reader} for this list:
gh workflow run queue-workflow-proof.yaml --repo ${REPOSITORY} --ref main -f pull_request=${pull} -f head=${head} -f reader='${reader}' -f reading=${result.fingerprint}`);
}

async function main(git, env) {
  const { GITHUB_SHA: base, HEAD: head, PULL_REQUEST: pull } = env;
  const { READER: reader = '', READING: reading } = env;
  if (!SHA.test(base) || !SHA.test(head) || !PULL.test(pull))
    throw new Error('Expected a pull request number and its full head commit');
  if (!READER.test(reader)) throw new Error('Expected the name of the reader');
  const response = await fetch(
    `https://api.github.com/repos/${REPOSITORY}/pulls/${pull}`,
    {
      headers: { authorization: `Bearer ${env.GH_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    }
  );
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const request = await response.json();
  if (
    request.state !== 'open' ||
    request.base.ref !== 'main' ||
    request.head.sha !== head ||
    request.head.repo?.full_name !== REPOSITORY
  )
    throw new Error(
      `${head} is not the head of an open pull request #${pull} from this repository to main`
    );
  git(['fetch', '--quiet', '--no-tags', '--filter=blob:none', 'origin', head]);
  const result = prove({ git, base, head });
  if (!result.problems.length && reading !== result.fingerprint)
    result.problems.push(
      'The fingerprint does not belong to this list. Read it again in a checkout of the current main'
    );
  const text = summary({ base, head, pull, reader, result });
  if (Buffer.byteLength(text) > MAX_SUMMARY)
    throw new Error('Split the pull request. Its summary is too long to show');
  appendFileSync(env.GITHUB_STEP_SUMMARY, text);
  console.log(
    `${result.files.length} changed files. The summary of this run lists all of them.`
  );
  for (const problem of result.problems)
    console.log(`::error::${plain(problem)}`);
  if (result.problems.length) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const git = (args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 60_000,
    });
  if (process.argv[2] === undefined) await main(git, process.env);
  else show(git, process.argv.slice(2));
}
