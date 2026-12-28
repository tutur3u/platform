const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');

/**
 * Fails when code names an AI model that its provider has switched off.
 * `packages/ai/src/credits/retired-models.json` holds the models and the files
 * that may still name one, each with a reason. The check reads no clock: a
 * model counts as off only once the list says so.
 */
const LIST_PATH = 'packages/ai/src/credits/retired-models.json';
const SCRIPT = 'scripts/check-retired-ai-models.js';
const ROOT = path.resolve(__dirname, '..');
// Applied migrations are history; newer ones set the values that run.
const FIRST_CHECKED_MIGRATION = '20261227';
const MIGRATION = /^apps\/database\/supabase\/migrations\/(\d{8})/u;
const NOT_SCANNED = [
  /^apps\/docs\//u,
  /(^|\/)(__tests__|e2e|tests?|integration_test)\//u,
  /[._](test|spec)\.[a-z]+$/u,
  /(^|\/)CHANGELOG\.md$/u,
  // Generated from the database, comments included.
  /^packages\/types\/src\/supabase\.ts$/u,
];

function isScannedFile(file) {
  if (!/^(apps|packages)\//u.test(file) || file === LIST_PATH) return false;
  const migration = MIGRATION.exec(file);
  if (migration) return migration[1] >= FIRST_CHECKED_MIGRATION;
  return !NOT_SCANNED.some((pattern) => pattern.test(file));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Matches a whole model name, with or without a provider prefix. */
function namePattern(name) {
  return new RegExp(`(?<![\\w.-])${escapeRegExp(name)}(?![\\w-]|\\.\\w)`, 'u');
}

function findRetiredModels(files, list) {
  const off = list.models
    .filter(({ state }) => state === 'off')
    .map((model) => ({ ...model, pattern: namePattern(model.name) }));
  const allowed = new Set(
    list.exceptions.flatMap(({ file, models }) =>
      models.map((name) => `${file}\0${name}`)
    )
  );
  const findings = [];
  for (const { file, source } of files) {
    if (!isScannedFile(file)) continue;
    for (const [index, line] of source.split('\n').entries()) {
      for (const { ends, name, pattern, replacement } of off) {
        if (allowed.has(`${file}\0${name}`) || !pattern.test(line)) continue;
        findings.push({ ends, file, line: index + 1, name, replacement });
      }
    }
  }
  return findings;
}

/** The text before the first digit, short enough for a cheap first search. */
function searchStems(models) {
  return [
    ...new Set(
      models
        .filter(({ state }) => state === 'off')
        .map(({ name }) => name.replace(/\d.*$/u, ''))
    ),
  ];
}

function readCandidates(list, root) {
  const stems = searchStems(list.models).flatMap((stem) => ['-e', stem]);
  const result = spawnSync(
    'git',
    [
      'grep',
      '--untracked',
      '-l',
      '-z',
      '-I',
      '-F',
      ...stems,
      '--',
      'apps',
      'packages',
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    // The list itself always matches, so an empty answer is a failure too.
    throw new Error('Could not search the source for AI model names');
  }
  return result.stdout
    .split('\0')
    .filter((file) => file && isScannedFile(file))
    .map((file) => ({
      file,
      source: readFileSync(path.join(root, file), 'utf8'),
    }));
}

function main() {
  const list = JSON.parse(readFileSync(path.join(ROOT, LIST_PATH), 'utf8'));
  const findings = findRetiredModels(readCandidates(list, ROOT), list);
  if (!findings.length) return;
  console.error(
    [
      'These AI models are switched off, so requests to them fail:',
      ...findings.map(
        ({ ends, file, line, name, replacement }) =>
          `${file}:${line} ${name} (off since ${ends}, use ${replacement})`
      ),
      `If the name is never sent to a provider, add the file to "exceptions" in ${LIST_PATH} with the reason.`,
    ].join('\n')
  );
  process.exitCode = 1;
}

if (require.main === module) main();

module.exports = {
  findRetiredModels,
  isScannedFile,
  LIST_PATH,
  readCandidates,
  SCRIPT,
  searchStems,
};
