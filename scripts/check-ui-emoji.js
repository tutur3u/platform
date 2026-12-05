#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { readGitTree } = require('./check-changed/committed-tree.js');

const { findEmojiLiterals } = require('./check-ui-emoji/extract.js');
const {
  extraSourceRoot,
  readWorkingText,
  uiSourceTree,
} = require('./check-ui-emoji/scope.js');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = 'scripts/check-ui-emoji-baseline.json';
const SCOPE = 2;

function scanUiEmoji(root = ROOT, snapshot, includes = () => true) {
  const tree = uiSourceTree(root, snapshot);
  const hits = {};
  for (const [file, source] of tree.readFiles(
    tree.files.filter((file) => tree.includes(file) && includes(file))
  )) {
    let literals;
    try {
      literals = findEmojiLiterals(source, file);
    } catch (error) {
      throw new Error(`Cannot scan ${file} for emoji: ${error.message}`, {
        cause: error,
      });
    }
    if (literals.length) hits[file] = literals;
  }
  return hits;
}

function literalCounts(literals) {
  const counts = {};
  for (const { hash } of literals) counts[hash] = (counts[hash] ?? 0) + 1;
  return counts;
}

function checkBaseline(hits, baseline, previous) {
  const errors = [];
  for (const [file, literals] of Object.entries(hits)) {
    const counts = {};
    for (const { hash, line, emoji } of literals) {
      counts[hash] = (counts[hash] ?? 0) + 1;
      if (counts[hash] > (baseline[file]?.[hash] ?? 0)) {
        errors.push(
          `${file}:${line} uses emoji ${emoji}. Use localized text or a shared icon.`
        );
      }
    }
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const found = literalCounts(hits[file] ?? []);
    for (const [hash, count] of Object.entries(allowed)) {
      if (
        !/^[a-f0-9]{64}$/.test(hash) ||
        !Number.isSafeInteger(count) ||
        count < 1
      ) {
        errors.push(`${file} has an invalid emoji baseline entry.`);
      } else if (previous && count > (previous[file]?.[hash] ?? 0)) {
        errors.push(`${file} adds to the emoji baseline.`);
      } else if (count > (found[hash] ?? 0)) {
        errors.push(
          `${file} has an unused emoji baseline entry. Remove it as you remove the emoji.`
        );
      }
    }
  }
  return errors;
}

function baselineFor(hits) {
  return Object.fromEntries(
    Object.entries(hits).map(([file, literals]) => [
      file,
      literalCounts(literals),
    ])
  );
}

function mergeBase(root, target, env) {
  const result = spawnSync(
    'git',
    ['merge-base', target, 'refs/remotes/origin/main'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  if (result.error) throw result.error;
  const sha = result.stdout.trim();
  if (result.status === 0 && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(sha))
    return sha;
  const message = `Cannot compute the emoji baseline base for ${target}. Fetch origin/main and its history or pass --base.`;
  if ((env.CI && env.CI !== 'false') || env.GITHUB_ACTIONS === 'true')
    throw new Error(message);
  console.warn(`${message} Skipping the baseline growth check.`);
}

function readBaseline(text, { legacy = false } = {}) {
  const { $scope, ...files } = JSON.parse(text);
  if ($scope === SCOPE || (legacy && $scope === undefined)) {
    return { files, version: $scope };
  }
  throw new Error(`Expected ${BASELINE} to use scope version ${SCOPE}.`);
}

function previousBaseline(root, ref) {
  if (!ref) return;
  const snapshot = readGitTree(root, ref);
  const text = snapshot.readText(BASELINE);
  // On introduction, grandfather only occurrences in the selected base tree.
  if (text === null) return baselineFor(scanUiEmoji(root, snapshot));
  const { files, version } = readBaseline(text, { legacy: true });
  if (version === SCOPE) return files;
  // An older baseline never covered the new directories. Only the old tree
  // can establish which occurrences already existed there.
  return {
    ...files,
    ...baselineFor(scanUiEmoji(root, snapshot, extraSourceRoot)),
  };
}

function main(args, root = ROOT, env = process.env) {
  const { values } = parseArgs({
    args,
    options: {
      base: { type: 'string' },
      commit: { type: 'string', multiple: true },
    },
  });
  const previous = new Map();
  let failed = false;
  for (const commit of values.commit ?? [undefined]) {
    const ref = values.base ?? mergeBase(root, commit ?? 'HEAD', env);
    if (!previous.has(ref)) previous.set(ref, previousBaseline(root, ref));
    const snapshot = commit ? readGitTree(root, commit) : undefined;
    const text = snapshot
      ? snapshot.readText(BASELINE)
      : readWorkingText(root, BASELINE);
    if (text === null) throw new Error(`Missing baseline ${BASELINE}`);
    const errors = checkBaseline(
      scanUiEmoji(root, snapshot),
      readBaseline(text).files,
      previous.get(ref)
    );
    if (!errors.length) continue;
    failed = true;
    console.error(errors.join('\n'));
  }
  if (!failed) console.log('No new emoji literals in UI source');
  return failed ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  baselineFor,
  checkBaseline,
  findEmojiLiterals,
  literalCounts,
  main,
  scanUiEmoji,
};
