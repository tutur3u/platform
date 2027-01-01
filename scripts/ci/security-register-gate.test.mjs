import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  readFreshSecurityRegister,
  securityRegisterHold,
} from './security-register-gate.mjs';

const main = 'a'.repeat(40);
const repository = { full_name: 'tutur3u/platform' };
const now = Date.parse('2027-01-01T10:00:00Z');
const date = (elapsed) =>
  new Date(now - elapsed * 60 * 60 * 1000).toISOString();
const run = (event, id, age) => ({
  id,
  event,
  status: 'completed',
  path: '.github/workflows/security-checks.yaml',
  head_branch: 'main',
  repository,
  head_repository: repository,
  head_sha: main,
  created_at: date(age),
  run_attempt: 1,
});
const scheduled = run('schedule', 1, 26.5);
const manual = run('workflow_dispatch', 2, 2);

function evidence({ runs = [scheduled], bad = {}, unread = '' } = {}) {
  return async (path) => {
    if (unread && path.includes(unread)) throw new Error('unreadable');
    if (path.startsWith('actions/workflows/')) {
      assert.match(
        path,
        /branch=main&event=(schedule|workflow_dispatch)&per_page=100$/u
      );
      const matched = runs.filter((record) =>
        path.includes('event=' + record.event)
      );
      return { total_count: matched.length, workflow_runs: matched };
    }
    const id = Number(path.split('/')[2]);
    const record = runs.find((one) => one.id === id);
    return {
      total_count: 1,
      jobs: [
        {
          name: 'Findings register',
          status: 'completed',
          conclusion: 'success',
          completed_at: date(id === 1 ? 26 : 1),
          head_sha: main,
          run_id: id,
          run_attempt: record.run_attempt,
          ...bad,
        },
      ],
    };
  };
}

test('register at the freshness boundary is accepted; stale, future, red and missing holds', async () => {
  assert.equal((await readFreshSecurityRegister(evidence(), now)).source, main);
  for (const bad of [
    { completed_at: date(26.01) },
    { completed_at: date(-1) },
    { conclusion: 'failure' },
    { conclusion: 'skipped' },
    { name: 'Secret scan' },
    { head_sha: 'b'.repeat(40) },
    { run_attempt: 2 },
    { run_id: 2 },
  ])
    assert.equal(
      (await readFreshSecurityRegister(evidence({ bad }), now)).source,
      null
    );
  assert.equal(
    (await readFreshSecurityRegister(evidence({ runs: [] }), now)).reason,
    'register-missing'
  );
  for (const unread of ['event=schedule', 'event=workflow_dispatch', '/jobs?'])
    assert.equal(
      (await readFreshSecurityRegister(evidence({ unread }), now)).reason,
      'register-unreadable'
    );
});

test('newer manual register supersedes the scheduled one even when it failed', async () => {
  for (const conclusion of ['success', 'failure']) {
    const read = evidence({ runs: [scheduled, manual] });
    const seen = [];
    const result = await readFreshSecurityRegister(async (path) => {
      seen.push(path);
      const value = await read(path);
      if (path.includes('/runs/2/')) value.jobs[0].conclusion = conclusion;
      return value;
    }, now);
    assert.deepEqual(
      result,
      conclusion === 'success'
        ? { source: main, reason: null }
        : { source: null, reason: 'register-failed' }
    );
    assert.deepEqual(
      seen.filter((path) => path.startsWith('actions/runs/')),
      ['actions/runs/2/attempts/1/jobs?per_page=100']
    );
  }
});

test('the candidate and register must have identical root and nested lockfiles', async () => {
  const cwd = process.cwd();
  const tmp = mkdtempSync(join(tmpdir(), 'register-locks-'));
  const git = (...args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  const commit = (message) => {
    git('add', '.');
    git(
      '-c',
      'user.name=vhpx',
      '-c',
      'user.email=contact@vohoangphuc.com',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '-qm',
      message
    );
    return git('rev-parse', 'HEAD');
  };
  try {
    process.chdir(tmp);
    git('init', '-q');
    mkdirSync('nested');
    writeFileSync('bun.lock', 'one');
    writeFileSync('nested/pnpm-lock.yaml', 'one');
    const base = commit('base');
    writeFileSync('notes.md', 'unrelated');
    const docs = commit('docs');
    writeFileSync('nested/pnpm-lock.yaml', 'two');
    const nested = commit('nested lock');
    writeFileSync('bun.lock', 'two');
    const root = commit('root lock');
    assert.equal(
      await securityRegisterHold({ source: base, reason: null }, docs),
      null
    );
    assert.equal(
      await securityRegisterHold({ source: docs, reason: null }, nested),
      'lockfiles-changed'
    );
    assert.equal(
      await securityRegisterHold({ source: nested, reason: null }, root),
      'lockfiles-changed'
    );
    assert.equal(
      await securityRegisterHold({ source: base, reason: null }, docs, () => {
        throw new Error('unreadable');
      }),
      'lockfiles-unreadable'
    );
  } finally {
    process.chdir(cwd);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('an active register or rerun suppresses an older green register', async () => {
  for (const run_attempt of [1, 2]) {
    const pending = { ...manual, run_attempt, status: 'in_progress' };
    assert.deepEqual(
      await readFreshSecurityRegister(
        evidence({ runs: [scheduled, pending] }),
        now
      ),
      { source: null, reason: 'register-pending' }
    );
  }
});

test('an old rerun remains visible beyond the recent page', async () => {
  const result = await readFreshSecurityRegister(async (path) => {
    if (!path.includes('event=schedule'))
      return { total_count: 0, workflow_runs: [] };
    if (!path.includes('&status='))
      return {
        total_count: 101,
        workflow_runs: Array.from({ length: 100 }, (_, i) =>
          run('schedule', i + 2, 1)
        ),
      };
    if (path.endsWith('&status=in_progress'))
      return {
        total_count: 1,
        workflow_runs: [
          { ...scheduled, status: 'in_progress', run_attempt: 2 },
        ],
      };
    return { total_count: 0, workflow_runs: [] };
  }, now);
  assert.deepEqual(result, { source: null, reason: 'register-pending' });
});
