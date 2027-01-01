// Finds the repository files outside the app folder that the React Native store
// run and its timer use, so a test can require each of them on the stop list.
//
// It starts at the workflow jobs and follows local actions, called workflows,
// scripts named in shell text, imports and file names in code. A name counts
// when a tracked file has it. This finds more than is really used, never less
// than is written down as a plain name.
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { dirname, join, normalize, resolve } = require('node:path');
const { readWorkflow } = require('../../ci/workflow-yaml-test-helper');

const ROOT = resolve(__dirname, '../../..');
const APP = 'apps/mobile-react-native/';
const TOKEN =
  /[\w@.%-]*(?:\/[\w@.%-]+)*\.(?:[cm]?[jt]sx?|json|sh|py|swift|rb|yaml|yml|toml|plist|lock|npmrc)\b/gu;

/** Tests of the delivery scripts: they check a build and are no part of it. */
const isTest = (file) => /\.test\.[cm]?[jt]s$/u.test(file);

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

function jobsOf(file) {
  const { jobs } = readWorkflow(file.split('/').at(-1), { raw: true });
  return Object.values(jobs);
}

function outsideFiles(workflows) {
  const tracked = new Set(trackedFiles());
  const found = new Map();
  const queue = [];
  const add = (file, from) => {
    if (!tracked.has(file) || found.has(file)) return;
    found.set(file, from);
    queue.push(file);
  };
  const addAction = (use, from) => {
    if (!use?.startsWith('./')) return;
    const path = normalize(use);
    if (/\.ya?ml$/u.test(path)) return add(path, from);
    for (const file of tracked)
      if (file.startsWith(`${path}/`)) add(file, from);
  };
  const { scripts } = require('../../../package.json');
  const scan = (text, from, bases) => {
    // `bun check:mobile` names a script of the root package.json.
    for (const [, name] of text.matchAll(/\bbun (?:run )?([\w:-]+)/gu))
      if (scripts[name]) text += ` ${scripts[name]}`;
    for (const [token] of text.matchAll(TOKEN))
      for (const base of bases) {
        const file = normalize(join(base, token));
        if (!file.startsWith('..')) add(file, from);
      }
  };
  for (const file of workflows) add(file, 'start');
  // Read by the package manager and by Node before any script runs.
  for (const file of tracked)
    if (
      /^(?:package\.json|bun\.lock|bunfig\.toml|\.npmrc|\.node-version|patches\/.+)$/u.test(
        file
      )
    )
      add(file, 'the tools');
  // The build scripts of the app name files outside it.
  for (const file of tracked)
    if (
      /^apps\/mobile-react-native\/(?:distribution|plugins|modules)\/|^apps\/mobile-react-native\/[^/]+$/u.test(
        file
      ) &&
      !file.endsWith('.md')
    )
      add(file, 'the app');
  // Source files of the app that import a file outside it.
  for (const file of tracked)
    if (
      /^apps\/mobile-react-native\/src\/.*\.tsx?$/u.test(file) &&
      !/\.test\.tsx?$/u.test(file)
    )
      for (const [, name] of readFileSync(join(ROOT, file), 'utf8').matchAll(
        /['"]((?:\.\.\/){2,}[^'"]+)['"]/gu
      )) {
        const path = normalize(join(dirname(file), name));
        if (!path.startsWith(APP))
          for (const end of ['', '.ts', '.tsx', '/index.ts'])
            add(`${path}${end}`, file);
      }
  while (queue.length) {
    const file = queue.shift();
    if (/^\.github\/workflows\//u.test(file)) {
      for (const job of jobsOf(file)) {
        addAction(job.uses, file);
        for (const step of job.steps ?? []) {
          addAction(step.uses, file);
          scan(JSON.stringify(step), file, ['', APP]);
        }
      }
      continue;
    }
    if (isTest(file) || /\.(?:lock|json|toml|plist)$/u.test(file)) continue;
    const text = readFileSync(join(ROOT, file), 'utf8');
    if (file.startsWith('.github/actions/') && /\.ya?ml$/u.test(file))
      for (const [, use] of text.matchAll(/uses:\s*(\.\/\S+)/gu))
        addAction(use, file);
    // Comments may name files that nothing reads.
    // A type import is gone when the script runs.
    const code = text
      .replace(/^\s*(?:\/\/|#(?!!)|\*).*$/gmu, '')
      .replace(/^(?:im|ex)port type [^;]*;$/gmu, '');
    if (/\.[cm]?[jt]sx?$/u.test(file)) {
      for (const [, name] of code.matchAll(
        /(?:\bfrom|\bimport|\brequire\(|\bimport\(|\bURL\()\s*['"](\.[^'"]+)['"]/gu
      ))
        for (const end of ['', '.ts', '.js', '.json', '.mjs', '/index.js'])
          add(normalize(join(dirname(file), `${name}${end}`)), file);
      // The CI switch names many files as data; it runs none of them.
      if (file.endsWith('.ts')) continue;
    }
    // Shell scripts call their neighbours through a folder variable.
    scan(
      code
        .replace(/\$\{?\w+\}?\//gu, '')
        .replace(/\.github\/workflows\/[\w.-]+/gu, ''),
      file,
      ['', dirname(file), ...(file.startsWith(APP) ? [APP] : [])]
    );
  }
  return new Map([...found].filter(([file]) => !file.startsWith(APP)));
}

module.exports = { outsideFiles };
