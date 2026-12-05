#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { readGitTree } = require('./check-changed/committed-tree.js');

const {
  findEmojiLiterals,
  findEmojiMessages,
} = require('./check-ui-emoji/extract.js');
const {
  extraSourceRoot,
  messageLocale,
  readWorkingText,
  uiSourceTree,
} = require('./check-ui-emoji/scope.js');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = 'scripts/check-ui-emoji-baseline.json';
const SCOPE = 2;
const CATALOG_BASELINES = [
  ['en', 'scripts/check-ui-emoji/messages-en-baseline.json'],
  ['vi', 'scripts/check-ui-emoji/messages-vi-baseline.json'],
];

function scanUiEmoji(root = ROOT, snapshot, includes = () => true) {
  const tree = uiSourceTree(root, snapshot);
  const hits = {};
  for (const [file, source] of tree.readFiles(
    tree.files.filter((file) => tree.includes(file) && includes(file))
  )) {
    let literals;
    try {
      literals = messageLocale(file)
        ? findEmojiMessages(source)
        : findEmojiLiterals(source, file);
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
  if (Object.keys(files).some(messageLocale))
    throw new Error('Catalog entries belong in their locale baselines.');
  if ($scope === SCOPE || (legacy && $scope === undefined)) {
    return { files, version: $scope };
  }
  throw new Error(`Expected ${BASELINE} to use scope version ${SCOPE}.`);
}

function catalogBaseline(text, locale) {
  if (text === null) return null;
  const files = JSON.parse(text);
  if (Object.keys(files).some((file) => messageLocale(file) !== locale))
    throw new Error('Unexpected file in the ' + locale + ' message baseline.');
  return files;
}

/** The source baseline plus each locale baseline, read through readText. */
function readBaselines(readText) {
  const text = readText(BASELINE);
  if (text === null) throw new Error(`Missing baseline ${BASELINE}`);
  const baseline = readBaseline(text).files;
  for (const [locale, file] of CATALOG_BASELINES) {
    Object.assign(baseline, catalogBaseline(readText(file), locale));
  }
  return baseline;
}

function previousBaseline(root, ref) {
  if (!ref) return;
  const snapshot = readGitTree(root, ref);
  const text = snapshot.readText(BASELINE);
  const source = text === null ? null : readBaseline(text, { legacy: true });
  const previous = { ...source?.files };
  const untrackedLocales = new Set();
  for (const [locale, file] of CATALOG_BASELINES) {
    const entries = catalogBaseline(snapshot.readText(file), locale);
    if (entries) Object.assign(previous, entries);
    else untrackedLocales.add(locale);
  }
  if (source?.version === SCOPE && !untrackedLocales.size) return previous;

  // An older tree can grandfather only occurrences it already contains in
  // the directories or locales that its baseline did not cover.
  const newlyCovered = (file) => {
    const locale = messageLocale(file);
    if (locale) return untrackedLocales.has(locale);
    return !source || (source.version !== SCOPE && extraSourceRoot(file));
  };
  return {
    ...previous,
    ...baselineFor(scanUiEmoji(root, snapshot, newlyCovered)),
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
    const readText =
      snapshot?.readText ?? ((file) => readWorkingText(root, file));
    const baseline = readBaselines(readText);
    const errors = checkBaseline(
      scanUiEmoji(root, snapshot),
      baseline,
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
  findEmojiMessages,
  literalCounts,
  main,
  readBaselines,
  scanUiEmoji,
};
