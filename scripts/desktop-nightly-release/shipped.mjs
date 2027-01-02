// Which changes of main a Nightly brings to people since the one before. It reads
// the history of Git and runs no file of any commit but the one it is from.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { WORKFLOW } from './contract.mjs';

const DAY = 86_400_000;
const COMMIT = /^[a-f0-9]{40}$/u;

/** What decides, builds, signs, checks, publishes or withdraws a Nightly. */
export const RELEASE = [
  'scripts/desktop-canary/prepare.mjs',
  'scripts/desktop-canary/signed-use',
  'scripts/desktop-dev',
  'scripts/desktop-line',
  'scripts/desktop-nightly',
  'scripts/desktop-nightly-gateway',
  'scripts/desktop-nightly-release',
  ':(glob).github/workflows/desktop-nightly-*.yaml',
  `.github/workflows/${WORKFLOW}`,
];

const APP = 'apps/desktop/app';
/**
 * Parts of the app that install an update, hold a key or start the engine, and
 * what the app is packed and signed with. An entry with a slash at its end is a
 * folder.
 */
export const SENSITIVE = [
  'bun.lock',
  'engine/',
  'package.json',
  'packaging/',
  'src/main/accounts/',
  'src/main/ai-models/',
  'src/main/config.ts',
  'src/main/dev/key-file.ts',
  'src/main/engine/',
  'src/main/key-window/',
  'src/main/lumen-start.ts',
  'src/main/lumen/',
  'src/main/main.ts',
  'src/main/no-dev.ts',
  'src/main/no-private-update.ts',
  'src/main/offer-download.ts',
  'src/main/plain-start.ts',
  'src/main/private-update/',
  'src/main/this-mac/',
  'src/main/unpacked-update.ts',
  'src/main/update-activity.ts',
  'src/main/update-notice.ts',
  'src/main/updater.ts',
  'src/main/updates/',
  'src/main/val/',
].map((path) => `${APP}/${path}`);

/** Everything outside the app builds, signs or releases, except its pages. */
export function isSensitive(path) {
  if (path.startsWith(`${APP}/`))
    return SENSITIVE.some((entry) =>
      entry.endsWith('/') ? path.startsWith(entry) : path === entry
    );
  return path.startsWith('scripts/') || path.startsWith('.github/');
}

/** The build job reads these parts of the source commit, and no others. */
export function shippedPaths(workflow) {
  const [, list] =
    /\n {10}path: source\n {10}sparse-checkout-cone-mode: false\n {10}sparse-checkout: \|\n((?: {12}\/.+\n)+)/u.exec(
      workflow
    ) ?? [];
  assert.ok(list, 'Unknown what the build reads');
  return list
    .trim()
    .split(/\n\s*/u)
    .map((line) => `:(glob)${line.slice(1)}${line.endsWith('/') ? '**' : ''}`);
}

const git = (args, cwd) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  });

/**
 * Gets the history of main without files. The source of a Nightly is at most 7
 * days older than its offer, so this reaches the Nightly before.
 */
export function fetchHistory(dispatch, published, root) {
  const since = new Date(Date.parse(published) - 8 * DAY).toISOString();
  git(
    [
      ...['fetch', '--no-tags', '--no-write-fetch-head', '--filter=blob:none'],
      ...[`--shallow-since=${since}`, 'origin', dispatch],
    ],
    root
  );
}

/**
 * The changes between `before` and `source` that the app takes in, and those up
 * to `dispatch` in the files that release it, because these run from there. Each
 * one is a commit on main's own line, compared with the commit before it.
 */
export function changesBetween(
  { before, source, dispatch },
  { workflow, inputs },
  root = join(import.meta.dirname, '../..')
) {
  for (const commit of [before, source, dispatch]) assert.match(commit, COMMIT);
  const line = git(['rev-list', '--first-parent', dispatch], root)
    .trim()
    .split('\n');
  const [from, to] = [before, source].map((commit) => line.indexOf(commit));
  assert.ok(from >= 0 && to >= 0, 'Not on the line of main');
  assert.ok(to < from, 'Not newer than the Nightly before');
  const found = new Map();
  const look = (commits, paths) => {
    for (const commit of commits) {
      const touched = git(
        [
          ...['diff-tree', '--no-renames', '--name-only', '-r', '-z'],
          ...[`${commit}^1`, commit, '--', ...paths],
        ],
        root
      )
        .split('\0')
        .filter(Boolean);
      if (touched.length)
        found.set(commit, [...(found.get(commit) ?? []), ...touched]);
    }
  };
  look(line.slice(to, from), shippedPaths(workflow));
  look(line.slice(0, from), [...RELEASE, ...inputs]);
  return [...found].map(([commit, paths]) => ({
    commit,
    needsSecurity: paths.some(isSensitive),
  }));
}
