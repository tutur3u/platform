import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AI_BYOK_APPROVAL } from '../../packages/utils/src/workspace-secrets/ai-byok-approval.ts';
import {
  COHORT_MESSAGE,
  checkAiByokCohort,
  EXPIRY_MESSAGE,
} from './ai-byok-cohort.mjs';

const ids = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
];
const other = '00000000-0000-4000-8000-000000000003';
const sameSizeOtherMember = [ids[0], other];
const hash = (list) =>
  createHash('sha256')
    .update([...list].sort().join(','))
    .digest('hex');
const approved = {
  cohortSha256: hash(ids),
  cohortSize: 2,
  expiresAt: AI_BYOK_APPROVAL.expiresAt,
};
const env = (over = {}) => ({
  AI_BYOK_ENABLED: 'true',
  AI_BYOK_WORKSPACE_ALLOWLIST: ids.join(','),
  AI_BYOK_ALLOWLIST_EXPIRES_AT: approved.expiresAt,
  ...over,
});
const now = Date.parse('2026-12-11T00:00:00Z');
const expiry = Date.parse(approved.expiresAt);
const wrongExpiries = ['2026-12-07T17:00:00Z', '', undefined];

test('pins the two-workspace cohort and the 12 December expiry', () => {
  assert.deepEqual(AI_BYOK_APPROVAL, {
    cohortSha256:
      '83454948f8e439837e0435621c0de7fabae1a05182df7c4340f27bed7ddfe53d',
    cohortSize: 2,
    expiresAt: '2026-12-12T11:00:00Z',
  });
});

test('does nothing with the flag off', () => {
  checkAiByokCohort({ AI_BYOK_ENABLED: 'false' }, now, approved);
});

test('accepts the approved cohort before the expiry', () => {
  checkAiByokCohort(env(), now, approved);
  checkAiByokCohort(env(), expiry - 1, approved);
});

test('refuses another member at the approved size', () => {
  assert.throws(
    () =>
      checkAiByokCohort(
        env({ AI_BYOK_WORKSPACE_ALLOWLIST: sameSizeOtherMember.join(',') }),
        now,
        approved
      ),
    { message: COHORT_MESSAGE }
  );
});

// The digest matches each list here, so only the size can refuse it.
test('refuses another size even when the digest matches', () => {
  for (const list of [[ids[0]], [...ids, other]]) {
    assert.throws(
      () =>
        checkAiByokCohort(
          env({ AI_BYOK_WORKSPACE_ALLOWLIST: list.join(',') }),
          now,
          { ...approved, cohortSha256: hash(list) }
        ),
      { message: COHORT_MESSAGE }
    );
  }
});

test('refuses the approved cohort at and after the expiry', () => {
  for (const at of [expiry, expiry + 1]) {
    assert.throws(() => checkAiByokCohort(env(), at, approved), {
      message: EXPIRY_MESSAGE,
    });
  }
});

test('refuses the approved cohort with another expiry value', () => {
  for (const value of wrongExpiries) {
    assert.throws(
      () =>
        checkAiByokCohort(
          env({ AI_BYOK_ALLOWLIST_EXPIRES_AT: value }),
          now,
          approved
        ),
      { message: EXPIRY_MESSAGE }
    );
  }
});

// The CI entry is spawned as a process: it must assert however it is launched.
const script = fileURLToPath(
  new URL('./check-ai-byok-cohort.mjs', import.meta.url)
);

// Runs before the entry: freezes its clock and, for `fixture`, swaps the
// pinned digest for the fixture cohort's, so the expiry check is reachable.
function preload(at, fixture) {
  const swap = `
    import { registerHooks } from 'node:module';
    registerHooks({
      load(url, context, nextLoad) {
        const loaded = nextLoad(url, context);
        if (!url.endsWith('/workspace-secrets/ai-byok-approval.ts'))
          return loaded;
        const source = Buffer.from(loaded.source).toString('utf8');
        return {
          ...loaded,
          source: source.replace(
            '${AI_BYOK_APPROVAL.cohortSha256}',
            '${approved.cohortSha256}'
          ),
        };
      },
    });`;
  const code = `${fixture ? swap : ''}\nDate.now = () => ${at};`;
  return `data:text/javascript,${encodeURIComponent(code)}`;
}

function run(entry, runEnv, { at = now, fixture = true } = {}) {
  return spawnSync(
    process.execPath,
    ['--import', preload(at, fixture), entry],
    {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...runEnv },
    }
  );
}

function assertPasses(result) {
  assert.equal(result.status, 0, result.stderr);
}

// Exit code 1 with the check's own message, and not the other check's: a
// loader or syntax error satisfies neither.
function assertRefuses(result, message) {
  assert.equal(result.status, 1, result.stderr);
  assert.ok(result.stderr.includes(message), result.stderr);
  const unexpected =
    message === COHORT_MESSAGE ? EXPIRY_MESSAGE : COHORT_MESSAGE;
  assert.ok(!result.stderr.includes(unexpected), result.stderr);
}

const wrongCohort = env({
  AI_BYOK_WORKSPACE_ALLOWLIST: sameSizeOtherMember.join(','),
});

test('entry exits zero for the approved cohort before the expiry', () => {
  assertPasses(run(script, env()));
});

test('entry exits 1 for another member at the approved size', () => {
  assertRefuses(run(script, wrongCohort), COHORT_MESSAGE);
});

test('entry holds the real pin against a fixture cohort', () => {
  assertRefuses(run(script, env(), { fixture: false }), COHORT_MESSAGE);
});

test('entry exits 1 for a wrong expiry value', () => {
  for (const value of wrongExpiries.filter((value) => value !== undefined)) {
    assertRefuses(
      run(script, env({ AI_BYOK_ALLOWLIST_EXPIRES_AT: value })),
      EXPIRY_MESSAGE
    );
  }
});

test('entry exits 1 once the approval has expired', () => {
  assertRefuses(run(script, env(), { at: expiry }), EXPIRY_MESSAGE);
});

test('entry exits zero with the flag off', () => {
  assertPasses(run(script, { AI_BYOK_ENABLED: 'false' }));
  assertPasses(run(script, {}));
});

test('entry still asserts when launched through a symlink', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'byok-entry-'));
  try {
    const link = path.join(dir, 'check.mjs');
    symlinkSync(script, link);
    assertRefuses(run(link, wrongCohort), COHORT_MESSAGE);
    assertPasses(run(link, env()));
    assertPasses(run(link, { AI_BYOK_ENABLED: 'false' }));
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
