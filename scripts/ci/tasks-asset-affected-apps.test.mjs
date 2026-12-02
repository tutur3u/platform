import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { calculate, loadExtraEdges } from './affected-apps.mjs';

test('a Tasks public asset manifest change selects Gateway', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'tasks-asset-edge-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = (message) => {
    git('add', '.');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };

  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  for (const app of ['tasks', 'gateway']) {
    mkdirSync(join(cwd, 'apps', app), { recursive: true });
    writeFileSync(
      join(cwd, 'apps', app, 'package.json'),
      JSON.stringify({ name: `@fixture/${app}` })
    );
  }
  const base = commit('fixture');
  const prefix = 'apps/tasks/src/runtime/public-assets';
  mkdirSync(join(cwd, 'apps/tasks/src/runtime'), { recursive: true });
  writeFileSync(
    join(cwd, `${prefix}.ts`),
    'export const PUBLIC_ASSETS = [];\n'
  );
  const head = commit('Tasks asset manifest');
  const extraEdges = { [prefix]: loadExtraEdges()[prefix] };

  assert.deepEqual(calculate({ cwd, base, head, extraEdges }).apps, [
    'apps/gateway',
    'apps/tasks',
  ]);
});
