import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  writeFileSync,
  rmSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { affectedResult, planFromEnv } from './ci-plan.mjs';
import { verdict } from './affected-apps.mjs';
import {
  selectProgrammingApps,
  suspiciousEmptySelection,
} from './select-programming-apps.mjs';
import { decide, gate } from './affected-gate.mjs';

const affected = (apps) => ({
  mode: 'affected',
  apps,
  reason: 'workspace and documentation changes',
});

test('non-pull_request events always run, even with an unaffected result', () => {
  for (const eventName of [
    'push',
    'workflow_dispatch',
    'workflow_call',
    'schedule',
    '',
  ]) {
    assert.equal(
      decide({ eventName, apps: 'cms', result: affected([]) }).run,
      true,
      eventName
    );
  }
});
test('pull_request runs when the app is listed', () => {
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'cms',
      result: affected(['apps/cms']),
    }).run,
    true
  );
});
test('pull_request skips when the app is not listed', () => {
  assert.deepEqual(
    decide({
      eventName: 'pull_request',
      apps: 'cms',
      result: affected(['apps/forms']),
    }),
    { run: false, reason: 'cms not affected' }
  );
  assert.equal(
    decide({ eventName: 'pull_request', apps: 'cms', result: affected([]) })
      .run,
    false
  );
});
test('app names are matched exactly, not by prefix', () => {
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'mail',
      result: affected(['apps/mail-extra']),
    }).run,
    false
  );
});
test('mode=all always runs', () => {
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'cms',
      result: { mode: 'all', apps: [], reason: 'x' },
    }).run,
    true
  );
});
test('mode all returns run=true for every app', () => {
  const result = {
    mode: 'all',
    apps: [],
    reason: 'changed path requires all apps',
  };
  const apps = readdirSync(path.resolve(import.meta.dirname, '../../apps'), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name);
  assert.ok(apps.length > 20);
  for (const app of apps)
    assert.equal(
      decide({ eventName: 'pull_request', apps: app, result }).run,
      true,
      app
    );
  assert.equal(
    decide({ eventName: 'pull_request', apps: apps.join(','), result }).run,
    true
  );
});
test('comma list runs when any app is affected', () => {
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'mail, calendar',
      result: affected(['apps/calendar']),
    }).run,
    true
  );
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'mail,calendar',
      result: affected(['apps/tasks']),
    }).run,
    false
  );
});
test('invalid or missing results, blank app and unknown app fail open', () => {
  for (const result of [
    undefined,
    null,
    'x',
    {},
    { mode: 'affected' },
    { mode: 'weird', apps: [] },
    { mode: 'affected', apps: [null] },
    { mode: 'affected', apps: ['cms'] },
  ]) {
    assert.equal(
      decide({ eventName: 'pull_request', apps: 'cms', result }).run,
      true
    );
  }
  assert.equal(
    decide({ eventName: 'pull_request', apps: '', result: affected([]) }).run,
    true
  );
  assert.equal(
    decide({ eventName: 'pull_request', apps: ' , ', result: affected([]) })
      .run,
    true
  );
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'ghost',
      result: affected([]),
      appExists: () => false,
    }).run,
    true
  );
});

function repo() {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'affected-gate-'));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 't@example.com');
  for (const [dir, name] of [
    ['packages/core', '@x/core'],
    ['packages/utils', '@x/utils'],
    ['apps/alpha', '@x/alpha'],
    ['apps/beta', '@x/beta'],
  ]) {
    mkdirSync(path.join(cwd, dir), { recursive: true });
    writeFileSync(
      path.join(cwd, dir, 'package.json'),
      JSON.stringify({
        name,
        dependencies:
          dir === 'apps/alpha' ? { '@x/core': '1', '@x/utils': '1' } : {},
      })
    );
  }
  mkdirSync(path.join(cwd, 'scripts/ci'), { recursive: true });
  writeFileSync(
    path.join(cwd, 'scripts/ci/ci-plan-catalog.json'),
    JSON.stringify({ alpha: ['apps/alpha/'], beta: ['apps/beta/'] })
  );
  git('add', '.');
  git('commit', '-qm', 'init');
  // `origin` is the repo itself so the gate's base fetch resolves locally.
  git('remote', 'add', 'origin', cwd);
  git('fetch', '-q', 'origin');
  git('checkout', '-q', '-b', 'pr');
  const change = (file) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), 'x\n');
    git('add', '.');
    git('commit', '-qm', file);
  };
  return {
    cwd,
    change,
    close: () => rmSync(cwd, { recursive: true, force: true }),
  };
}
const prEnv = (app) => ({
  EVENT_NAME: 'pull_request',
  BASE_REF: 'main',
  APP: app,
});

test('gate end to end: unaffected app skips, affected and transitive apps run', () => {
  const r = repo();
  try {
    r.change('apps/beta/index.js');
    assert.equal(
      gate(prEnv('alpha'), { cwd: r.cwd, extraEdges: {} }).run,
      false
    );
    assert.equal(gate(prEnv('beta'), { cwd: r.cwd, extraEdges: {} }).run, true);
    assert.equal(
      gate(prEnv('alpha,beta'), { cwd: r.cwd, extraEdges: {} }).run,
      true
    );
    r.change('packages/core/index.js');
    assert.equal(
      gate(prEnv('alpha'), { cwd: r.cwd, extraEdges: {} }).run,
      true
    );
  } finally {
    r.close();
  }
});
test('gate end to end: an extra edge makes the dependent app run', () => {
  const r = repo();
  try {
    r.change('apps/beta/index.js');
    assert.equal(
      gate(prEnv('alpha'), { cwd: r.cwd, extraEdges: {} }).run,
      false
    );
    assert.equal(
      gate(prEnv('alpha'), {
        cwd: r.cwd,
        extraEdges: { 'apps/beta/': ['apps/alpha'] },
      }).run,
      true
    );
  } finally {
    r.close();
  }
});
test('main push selects only the changed app closure and fails open without a base', () => {
  const r = repo();
  try {
    r.change('apps/beta/index.js');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: r.cwd,
      encoding: 'utf8',
    }).trim();
    const before = execFileSync('git', ['rev-parse', 'HEAD~1'], {
      cwd: r.cwd,
      encoding: 'utf8',
    }).trim();
    const env = {
      EVENT_NAME: 'push',
      REF: 'refs/heads/main',
      BEFORE_SHA: before,
      HEAD_SHA: head,
    };
    const alpha = gate(
      { ...env, APP: 'alpha' },
      { cwd: r.cwd, extraEdges: {} }
    );
    assert.equal(alpha.run, false);
    assert.equal(
      gate({ ...env, APP: 'beta' }, { cwd: r.cwd, extraEdges: {} }).run,
      true
    );
    assert.equal(
      gate(
        { ...env, APP: 'alpha', REF: 'refs/heads/production' },
        { cwd: r.cwd, extraEdges: {} }
      ).run,
      true
    );
    assert.equal(
      gate(
        { ...env, APP: 'alpha', BEFORE_SHA: '' },
        { cwd: r.cwd, extraEdges: {} }
      ).run,
      true
    );
    assert.equal(
      decide({
        eventName: 'push',
        apps: 'cms',
        result: affected([]),
      }).run,
      true
    );
    assert.equal(
      decide({
        eventName: 'push',
        ref: 'refs/heads/main',
        apps: 'cms',
        result: affected([]),
      }).run,
      false
    );
  } finally {
    r.close();
  }
});
test('gate end to end: fail-safe paths, unknown apps, missing/bad base and push all run', () => {
  const r = repo();
  try {
    r.change('apps/beta/index.js');
    assert.equal(
      gate(prEnv('ghost'), { cwd: r.cwd, extraEdges: {} }).run,
      true
    );
    assert.equal(
      gate(
        { ...prEnv('alpha'), BASE_REF: 'no-such-branch' },
        { cwd: r.cwd, extraEdges: {} }
      ).run,
      true
    );
    assert.equal(
      gate({ ...prEnv('alpha'), BASE_REF: '' }, { cwd: r.cwd, extraEdges: {} })
        .run,
      true
    );
    assert.equal(
      gate(
        { ...prEnv('alpha'), EVENT_NAME: 'push' },
        { cwd: r.cwd, extraEdges: {} }
      ).run,
      true
    );
    r.change('turbo.json');
    assert.equal(
      gate(prEnv('alpha'), { cwd: r.cwd, extraEdges: {} }).run,
      true
    );
  } finally {
    r.close();
  }
});
test('CLI writes run and reason to GITHUB_OUTPUT and exits 0', () => {
  const r = repo();
  try {
    r.change('apps/beta/index.js');
    const out = path.join(r.cwd, 'gh-output');
    writeFileSync(out, '');
    // Run a copy of the scripts next to an empty extra-edges file: the fixture repo has none of the real workspaces.
    const scripts = mkdtempSync(
      path.join(realpathSync(os.tmpdir()), 'affected-gate-scripts-')
    );
    try {
      for (const file of [
        'affected-gate.mjs',
        'affected-apps.mjs',
        'ci-plan.mjs',
      ])
        copyFileSync(
          path.resolve(import.meta.dirname, file),
          path.join(scripts, file)
        );
      writeFileSync(path.join(scripts, 'affected-apps.extra-edges.json'), '{}');
      execFileSync(
        process.execPath,
        [path.join(scripts, 'affected-gate.mjs')],
        {
          cwd: r.cwd,
          stdio: 'ignore',
          env: { ...process.env, ...prEnv('alpha'), GITHUB_OUTPUT: out },
        }
      );
    } finally {
      rmSync(scripts, { recursive: true, force: true });
    }
    assert.match(
      readFileSync(out, 'utf8'),
      /^run=false\nreason=alpha not affected\n$/u
    );
  } finally {
    r.close();
  }
});

test('utils unit tests do not select dependent app builds on main', () => {
  const r = repo();
  try {
    r.change('packages/utils/src/validation.test.ts');
    const env = {
      EVENT_NAME: 'push',
      REF: 'refs/heads/main',
      BEFORE_SHA: execFileSync('git', ['rev-parse', 'HEAD~1'], {
        cwd: r.cwd,
        encoding: 'utf8',
      }).trim(),
      APP: 'alpha',
    };
    assert.equal(gate(env, { cwd: r.cwd, extraEdges: {} }).run, false);
    r.change('packages/utils/src/validation.ts');
    assert.equal(gate(env, { cwd: r.cwd, extraEdges: {} }).run, true);
  } finally {
    r.close();
  }
});

test('PR and merge group builds skip package tests without narrowing Test or Type Check', () => {
  const r = repo();
  try {
    const base = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: r.cwd,
      encoding: 'utf8',
    }).trim();
    const options = { cwd: r.cwd, extraEdges: {}, ownership: {} };
    const review = { ...options, reviewBuild: true };
    const pr = prEnv('alpha');
    const queue = { EVENT_NAME: 'merge_group', QUEUE_BASE_SHA: base };
    for (const file of [
      'packages/utils/src/date.test.ts',
      'packages/utils/vitest.config.ts',
      'packages/core/src/card.spec.tsx',
      'packages/core/src/test-fixtures/example.ts',
      'packages/core/tests/fixtures/input.json',
      'packages/core/src/__fixtures__/case.txt',
    ])
      r.change(file);
    assert.equal(gate(pr, options).run, false);
    for (const env of [pr, queue]) {
      const result = affectedResult(planFromEnv(env, review));
      assert.equal(result.packageTestsOnly, true);
      assert.deepEqual(result.apps, []);
      const full = planFromEnv(env, options);
      for (const check of [full.test, full.typecheck]) {
        assert.equal(check.run, true);
        assert.ok(check.workspaces.includes('packages/core'));
        assert.ok(check.workspaces.includes('packages/utils'));
      }
    }
    const push = {
      EVENT_NAME: 'push',
      REF: 'refs/heads/main',
      BEFORE_SHA: base,
      APP: 'alpha',
    };
    assert.equal(gate(push, options).run, true);
    r.change('apps/beta/index.js');
    assert.deepEqual(affectedResult(planFromEnv(queue, review)).apps, [
      'apps/beta',
    ]);
    r.change('packages/core/src/index.ts');
    assert.equal(gate(pr, options).run, true);
    assert.deepEqual(affectedResult(planFromEnv(queue, review)).apps, [
      'apps/alpha',
      'apps/beta',
    ]);
  } finally {
    r.close();
  }
});

test('unrecognized package inputs retain dependent app builds', () => {
  const r = repo();
  try {
    for (const file of [
      'packages/core/src/fixtures/data.json',
      'packages/core/src/test-fixtures/unknown.bin',
      'packages/core/vitest.custom.ts',
      'packages/core/src/__fixtures__/Dockerfile.test.ts',
    ]) {
      const before = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: r.cwd,
        encoding: 'utf8',
      }).trim();
      r.change(file);
      const result = affectedResult(
        planFromEnv(
          { EVENT_NAME: 'merge_group', QUEUE_BASE_SHA: before },
          { cwd: r.cwd, extraEdges: {}, ownership: {}, reviewBuild: true }
        )
      );
      assert.ok(
        result.mode === 'all' || result.apps.includes('apps/alpha'),
        file
      );
    }
  } finally {
    r.close();
  }
});

test('repository prose preserves the empty build verdict only for package tests', () => {
  const r = repo();
  try {
    const base = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: r.cwd,
      encoding: 'utf8',
    }).trim();
    const events = [
      prEnv('alpha'),
      { EVENT_NAME: 'merge_group', QUEUE_BASE_SHA: base },
    ];
    const options = {
      cwd: r.cwd,
      extraEdges: {},
      ownership: {},
      reviewBuild: true,
    };
    r.change('packages/utils/vitest.config.ts');
    r.change('README.md');
    for (const env of events) {
      const selection = affectedResult(planFromEnv(env, options));
      assert.deepEqual(selection.apps, []);
      assert.equal(
        verdict({
          mode: selection.mode,
          apps: selectProgrammingApps(selection),
          codeChanged: suspiciousEmptySelection(selection, true),
          results: {},
        }).pass,
        true
      );
    }
    r.change('packages/utils/src/index.ts');
    for (const env of events) {
      const selection = affectedResult(planFromEnv(env, options));
      assert.deepEqual(selection.apps, ['apps/alpha']);
      assert.equal(selection.packageTestsOnly, undefined);
    }
  } finally {
    r.close();
  }
});

test('a missing, malformed or partial catalog keeps cross-app checks running', (t) => {
  const r = repo();
  t.after(r.close);
  const file = path.join(r.cwd, 'scripts/ci/ci-plan-catalog.json');
  const git = (...args) =>
    execFileSync('git', args, { cwd: r.cwd, stdio: 'ignore' });
  const app = 'meet';
  for (const name of [app, 'meet-realtime']) {
    mkdirSync(path.join(r.cwd, 'apps', name), { recursive: true });
    writeFileSync(
      path.join(r.cwd, 'apps', name, 'package.json'),
      JSON.stringify({ name })
    );
  }
  writeFileSync(
    file,
    JSON.stringify({ meet: ['apps/meet/', 'apps/meet-realtime/**'] })
  );
  git('add', '.');
  git('commit', '-qm', 'catalog');
  git('branch', '-f', 'main', 'HEAD');
  git('fetch', '-q', 'origin');
  writeFileSync(
    path.join(r.cwd, 'apps/meet-realtime/package.json'),
    JSON.stringify({ name: 'meet-realtime', version: '1.0.1' })
  );
  git('commit', '-qam', 'change realtime');
  const env = prEnv(app);
  const options = { cwd: r.cwd, extraEdges: {} };
  assert.equal(planFromEnv(env, options).uncertain, false);
  assert.equal(gate(env, options).run, true);
  rmSync(file);
  const check = () => {
    assert.equal(planFromEnv(env, options).uncertain, true);
    assert.equal(gate(env, options).run, true);
  };
  check();
  writeFileSync(file, JSON.stringify({ meet: ['apps/meet/'] }));
  check();
  for (const invalid of [
    '{',
    '{}',
    '[]',
    'null',
    '{"meet":[]}',
    '{"meet":["apps/meet/",null]}',
  ]) {
    writeFileSync(file, invalid);
    git('commit', '-qam', 'invalid catalog');
    check();
  }
});
