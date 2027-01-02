import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { WORKFLOW } from './contract.mjs';
import {
  changesBetween,
  fetchHistory,
  isSensitive,
  RELEASE,
  SENSITIVE,
  shippedPaths,
} from './shipped.mjs';
import { signingInputs } from './signing-inputs.mjs';

const root = join(import.meta.dirname, '../..');
const text = (path) => readFileSync(join(root, path), 'utf8');
const workflow = text(`.github/workflows/${WORKFLOW}`);
const inputs = ['scripts/shared/sign.mjs'];
const APP = 'apps/desktop/app/src';

function repository(t) {
  const folder = mkdtempSync(join(tmpdir(), 'nightly-shipped-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: folder,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        ...Object.fromEntries(
          ['AUTHOR', 'COMMITTER'].flatMap((who) => [
            [`GIT_${who}_NAME`, 'test'],
            [`GIT_${who}_EMAIL`, 'test@example.com'],
          ])
        ),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-q', '-b', 'main');
  const change = (...paths) => {
    for (const path of paths) {
      mkdirSync(join(folder, dirname(path)), { recursive: true });
      writeFileSync(join(folder, path), `${Math.random()}`);
    }
    git('add', '.');
    git('commit', '-q', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  const between = (before, source, dispatch = source, where = folder) =>
    changesBetween({ before, source, dispatch }, { workflow, inputs }, where);
  return { between, change, folder, git };
}

test('every change that goes out is found, and which ones need security', (t) => {
  const { between, change, git } = repository(t);
  const before = change('README.md');
  const page = change('apps/calendar/src/app/[locale]/page.tsx');
  change('apps/calendar/src/app/other.ts', 'packages/utils/src/other.ts');
  const plain = change(`${APP}/main/news/one.ts`);
  const update = change(`${APP}/main/updates/start.ts`, `${APP}/page/a.ts`);
  const source = change('README.md');
  // The app does not get this one, but its release runs that one.
  change(`${APP}/main/news/two.ts`);
  const rule = change('scripts/desktop-nightly-release/marks.mjs');
  const shared = change(inputs[0]);
  const daily = change('.github/workflows/desktop-nightly-daily.yaml');
  const found = (...list) =>
    between(...list)
      .map(({ commit, needsSecurity }) => [commit, needsSecurity])
      .sort();
  const normal = [
    [page, false],
    [plain, false],
    [update, true],
  ];
  assert.deepEqual(found(before, source), [...normal].sort());
  assert.deepEqual(
    found(before, source, git('rev-parse', 'HEAD')),
    [...normal, ...[rule, shared, daily].map((it) => [it, true])].sort()
  );
  for (const wrong of [
    [source, source],
    [source, before],
    ['a'.repeat(40), source],
    [before, rule, source],
  ])
    assert.throws(() => between(...wrong), /line of main|Not newer/u);
});

test('a change of a merged branch counts, and its commits are not the line of main', (t) => {
  const { between, change, git } = repository(t);
  const before = change('README.md');
  git('switch', '-q', '-c', 'side');
  const side = change(`${APP}/main/updater.ts`);
  git('switch', '-q', 'main');
  change('other.md');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
  const merge = git('rev-parse', 'HEAD');
  assert.deepEqual(between(before, merge), [
    { commit: merge, needsSecurity: true },
  ]);
  assert.throws(() => between(before, side, merge), /line of main/u);
  // A change that was taken back went through main twice.
  git('revert', '--no-edit', '-m', '1', merge);
  assert.equal(between(before, git('rev-parse', 'HEAD')).length, 2);
});

test('a checkout of one commit gets the history it needs, or stops', (t) => {
  const { between, change, folder, git } = repository(t);
  const before = change('README.md');
  const source = change(`${APP}/main/updater.ts`);
  git('config', 'uploadpack.allowFilter', 'true');
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  const shallow = `${folder}-shallow`;
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  git('clone', '-q', '--depth=1', `file://${folder}`, shallow);
  assert.throws(() => between(before, source, source, shallow));
  fetchHistory(source, new Date().toISOString(), shallow);
  assert.deepEqual(between(before, source, source, shallow), [
    { commit: source, needsSecurity: true },
  ]);
});

test('the lists name what is there, and every part that needs security', () => {
  for (const path of SENSITIVE)
    // An older copy of the app may not have a file yet, but this one does.
    assert.ok(existsSync(join(root, path)), path);
  for (const file of globSync(`${APP}/main/**/*.ts`, { cwd: root }))
    if (
      /safeStorage|autoUpdater|find-generic-password|from 'node:https?'/u.test(
        text(file)
      )
    )
      assert.ok(isSensitive(file), file);
  assert.ok(!isSensitive(`${APP}/main/news/one.ts`));
  assert.ok(!isSensitive('apps/calendar/src/app/page.tsx'));
  assert.ok(isSensitive(`.github/workflows/${WORKFLOW}`));
  assert.ok(shippedPaths(workflow).includes(':(glob)apps/desktop/app/**'));
  assert.throws(() => shippedPaths(workflow.replace('path: source', '')));
});

test('every script of the build job needs a mark too', () => {
  const [, build] = workflow.split(/\n {2}build:\n|\n {2}# A fresh Mac/u);
  const scripts = signingInputs(
    `  sign:\n${build.replaceAll('tools/scripts/', 'scripts/')}`
  );
  assert.ok(scripts.includes('scripts/desktop-nightly-release/make.mjs'));
  const signed = signingInputs(workflow);
  for (const path of scripts)
    assert.ok(
      signed.includes(path) ||
        RELEASE.some((it) => path === it || path.startsWith(`${it}/`)),
      path
    );
});
