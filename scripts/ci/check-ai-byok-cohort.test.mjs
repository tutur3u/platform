import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  APPROVED_COHORT_SHA256,
  APPROVED_COHORT_SIZE,
  APPROVED_EXPIRY,
  checkAiByokCohort,
} from './ai-byok-cohort.mjs';

const ids = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
];
const hash = (list) =>
  createHash('sha256')
    .update([...list].sort().join(','))
    .digest('hex');
const approved = { expiry: APPROVED_EXPIRY, sha256: hash(ids), size: 2 };
const env = (over = {}) => ({
  AI_BYOK_ENABLED: 'true',
  AI_BYOK_WORKSPACE_ALLOWLIST: ids.join(','),
  AI_BYOK_ALLOWLIST_EXPIRES_AT: APPROVED_EXPIRY,
  ...over,
});
const script = fileURLToPath(
  new URL('./check-ai-byok-cohort.mjs', import.meta.url)
);
const now = Date.parse('2026-12-11T00:00:00Z');

test('pins the two-workspace cohort and the 12 December expiry', () => {
  assert.equal(APPROVED_COHORT_SIZE, 2);
  assert.equal(
    APPROVED_COHORT_SHA256,
    '83454948f8e439837e0435621c0de7fabae1a05182df7c4340f27bed7ddfe53d'
  );
  assert.equal(APPROVED_EXPIRY, '2026-12-12T11:00:00Z');
});

test('does nothing with the flag off', () => {
  checkAiByokCohort({ AI_BYOK_ENABLED: 'false' }, now, approved);
});

test('accepts the approved cohort before the expiry', () => {
  checkAiByokCohort(env(), now, approved);
});

test('refuses a cohort of a different size or content', () => {
  assert.throws(() =>
    checkAiByokCohort(
      env({ AI_BYOK_WORKSPACE_ALLOWLIST: ids.concat(ids[0]).join(',') }),
      now,
      approved
    )
  );
  assert.throws(() =>
    checkAiByokCohort(
      env({ AI_BYOK_WORKSPACE_ALLOWLIST: ids[0] }),
      now,
      approved
    )
  );
});

test('refuses at or after the expiry and a different expiry value', () => {
  assert.throws(() =>
    checkAiByokCohort(env(), Date.parse(APPROVED_EXPIRY), approved)
  );
  assert.throws(() =>
    checkAiByokCohort(
      env({ AI_BYOK_ALLOWLIST_EXPIRES_AT: '2026-12-07T17:00:00Z' }),
      now,
      approved
    )
  );
});

// The CI entry is spawned as a process: it must assert however it is launched.
function run(script, env) {
  return spawnSync(process.execPath, [script], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
}
const wrongCohort = {
  AI_BYOK_ENABLED: 'true',
  AI_BYOK_WORKSPACE_ALLOWLIST: ids.join(','),
  AI_BYOK_ALLOWLIST_EXPIRES_AT: APPROVED_EXPIRY,
};

test('entry exits non-zero for a cohort that is not the approved one', () => {
  assert.notEqual(run(script, wrongCohort).status, 0);
});

test('entry exits non-zero for a wrong or expired expiry', () => {
  for (const expiry of ['2026-12-07T17:00:00Z', '', '2020-01-01T00:00:00Z']) {
    assert.notEqual(
      run(script, { ...wrongCohort, AI_BYOK_ALLOWLIST_EXPIRES_AT: expiry })
        .status,
      0
    );
  }
});

test('entry exits zero with the flag off', () => {
  assert.equal(run(script, { AI_BYOK_ENABLED: 'false' }).status, 0);
  assert.equal(run(script, {}).status, 0);
});

test('entry still asserts when launched through a symlink', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'byok-entry-'));
  try {
    const link = path.join(dir, 'check.mjs');
    symlinkSync(script, link);
    assert.notEqual(run(link, wrongCohort).status, 0);
    assert.equal(run(link, { AI_BYOK_ENABLED: 'false' }).status, 0);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test('the CI expiry and the Worker rollout deadline are the same instant', () => {
  const source = readFileSync(
    new URL(
      '../../packages/utils/src/workspace-secrets/ai-provider-protocol.ts',
      import.meta.url
    ),
    'utf8'
  );
  const match = source.match(/AI_BYOK_ROLLOUT_DEADLINE\s*=\s*'([^']+)'/u);
  assert.ok(match, 'AI_BYOK_ROLLOUT_DEADLINE literal not found');
  assert.equal(match[1], APPROVED_EXPIRY);
});
