// Usage: approve.mjs nightly|stable COMMIT
// Prints what approved.mjs of that gateway has to hold after COMMIT was read: the
// checksums of all that decides what is signed (`files`), and of all that checks and
// offers it (`offering`). It changes nothing. The gateway knows it only after a deploy.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { signingInputs } from '../desktop-nightly-release/signing-inputs.mjs';

const NAMED = /(?:\.github|scripts)\/[\w./-]*\w\.[a-z]+\b/gu;
const PATTERN = /(?:\.github|scripts)\/[\w./-]*[*?[{]\S*/u;
const LOADED = /['"`\s(=/]((?:\.\.?\/)*[\w@-][\w@./-]*\.[a-z]{1,12})\b/gu;
const TESTS = /\bnode(?: +-\S+)*? +--test(?![\w-])((?:[^\n]*\\\n)*[^\n]*)/gu;
const TEST_FILE = /^[\w./-]+\.test\.m?js$/u;
const COMMENT = /^\s*(?:\/\/|#|\*|\/\*).*$/gmu;
const SUM = /^[a-f0-9]{64}$/u;
const WEEKLY = 'scripts/desktop-stable/weekly';
const FLOWS = '.github/workflows/';

/**
 * Stable's run compares all of its tools itself, with the checksum in its rule. So
 * its gateway needs only that checksum, the workflow and what compares it.
 */
export const CHANNELS = {
  nightly: {
    signing: `${FLOWS}desktop-preview-release.yaml`,
    offering: `${FLOWS}desktop-nightly-promotion.yaml`,
    also: [
      // It decides whether a build needs a file of its own before it is signed.
      'scripts/desktop-nightly-release/standing.json',
      // It can change a file while it is checked out.
      '.gitattributes',
      // Scripts put these names together, so they can't be found in their text.
      ...[
        'Binding.m',
        'Decrypt.h',
        'Device.h',
        'Module.m',
        'Recipient.h',
        'Store.m',
      ].map((name) => `scripts/desktop-canary/native/${name}`),
      ...[
        'package-pin.json',
        'packaging/electron-builder.json',
        'packaging/engine.json',
        'src/main/config.ts',
      ].map((name) => `scripts/desktop-nightly/stable-inputs/${name}`),
    ],
  },
  stable: {
    signing: `${FLOWS}desktop-stable-promotion.yaml`,
    offering: `${FLOWS}desktop-stable-offer.yaml`,
    gate: `${WEEKLY}/gate.mjs`,
    rule: `${WEEKLY}/rule.json`,
  },
};

const isTest = (path) => /\.test\./u.test(path);

/**
 * A list can only have files that somebody has named. A pattern or a whole folder would
 * run a new file that no list knows.
 */
function assertNamed(path, text) {
  const [pattern] = text.match(PATTERN) ?? [];
  assert.ok(!pattern, `${path} names no single file: ${pattern}`);
  for (const [, given] of text.matchAll(TESTS)) {
    const names = given.split(/[\s\\]+/u).filter(Boolean);
    assert.ok(
      names.length && names.every((name) => TEST_FILE.test(name)),
      `${path} names no test:${given}`
    );
  }
}

/**
 * A workflow or a script with all that it names and loads: other workflows, scripts,
 * programs that it compiles, lists, and the keys it encrypts for. `all` has every
 * path of the commit, so nothing that is missing there is guessed.
 */
export function reachedFrom(starts, read, all) {
  const there = new Set(all);
  const seen = new Set();
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (/\.ya?ml$/u.test(path)) {
      const text = read(path).replace(COMMENT, '');
      assertNamed(path, text);
      for (const [name] of text.matchAll(NAMED)) {
        assert.ok(there.has(name), `${path} names a missing ${name}`);
        visit(name);
      }
      return;
    }
    const folder = posix.dirname(path);
    // Their names are put together while the script runs.
    for (const one of all)
      if (posix.dirname(one) === folder && one.endsWith('.agepub')) visit(one);
    if (!/\.(?:m?js|sh|py)$/u.test(path)) return;
    for (const [, name] of read(path).replace(COMMENT, '').matchAll(LOADED)) {
      const loaded = posix.join(folder, name);
      if (there.has(loaded) && !isTest(loaded)) visit(loaded);
    }
  };
  for (const path of starts) {
    assert.ok(there.has(path), `Missing: ${path}`);
    visit(path);
  }
  return [...seen].sort();
}

/** `read` gives a file of the commit that was read, and `all` are its paths. */
export function approvalOf(channel, read, all) {
  const { signing, offering, also = [], gate, rule } = CHANNELS[channel];
  const sumsOf = (paths) =>
    Object.fromEntries(
      [...new Set(paths)]
        .sort()
        .map((path) => [
          path,
          createHash('sha256').update(read(path)).digest('hex'),
        ])
    );
  const offered = sumsOf(reachedFrom([offering], read, all));
  if (rule) {
    const { tools } = JSON.parse(read(rule));
    assert.match(tools ?? '', SUM, 'The rule of this commit names no tools');
    const files = sumsOf([signing, ...reachedFrom([gate], read, all)]);
    return { tools, files, offering: offered };
  }
  const inputs = signingInputs(read(signing), read, (folder) =>
    all
      .filter((path) => path.startsWith(`${folder}/`))
      .map((path) => path.slice(folder.length + 1))
  );
  return {
    files: sumsOf([...reachedFrom([signing], read, all), ...inputs, ...also]),
    offering: offered,
  };
}

/** What this commit uses and the approved lists don't have. */
export function missingIn(approved, channel, read, all) {
  const used = approvalOf(channel, read, all);
  return ['files', 'offering'].flatMap((part) =>
    Object.keys(used[part]).filter(
      (path) => !Object.hasOwn(approved[part] ?? {}, path)
    )
  );
}

/** Reads one commit, or what is checked out now. */
export function treeOf(commit) {
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const git = (...given) =>
    execFileSync('git', given, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 100_000_000,
    });
  return {
    read: (path) => git('show', `${commit}:${path}`),
    all: git('ls-tree', '-r', '-z', '--name-only', commit)
      .split('\0')
      .filter(Boolean),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [channel, commit, ...rest] = process.argv.slice(2);
  assert.ok(Object.hasOwn(CHANNELS, channel ?? '') && !rest.length);
  assert.match(commit ?? '', /^[a-f0-9]{40}$/u, 'The whole commit');
  const { read, all } = treeOf(commit);
  console.log(JSON.stringify(approvalOf(channel, read, all), null, 2));
}
