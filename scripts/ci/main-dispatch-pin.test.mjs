import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkRequestBody } from './deploy-coordinator-grant-policy.mjs';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  assertGitHubCompareAncestor,
  assertNoNewerRelease,
  requireMainDispatchPin,
} from './independent-release-ci.mjs';
import { checkCurrentProduction } from './satellite-workers-production.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';

const S1 = '1'.repeat(40);
const S2 = '2'.repeat(40);
const S3 = '3'.repeat(40);
const OFF = '9'.repeat(40);

const baseEnv = (sha = S1, extra = {}) => ({
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: sha,
  ...extra,
});

function comparePayload(base, head, status, aheadBy = 1) {
  const url = `https://api.github.com/repos/tutur3u/platform/compare/${base}...${head}?per_page=1&page=2`;
  const payload = comparisonFor(url, status);
  if (status === 'ahead' && aheadBy === 1) {
    return { ...payload, ahead_by: 1, total_commits: 1, commits: [] };
  }
  return payload;
}

test('requireMainDispatchPin accepts an ancestor SHA on main when no newer release exists', () => {
  const gh = ([, path]) => {
    if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
      return { ref: 'refs/heads/main', object: { sha: S2 } };
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S2}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S2, 'ahead', 1);
    }
    throw new Error(`Unexpected path ${path}`);
  };
  const result = requireMainDispatchPin(baseEnv(S1), S1, gh, { head: S1 });
  assert.deepEqual(result, { source: S1, mainHead: S2 });
});

test('requireMainDispatchPin accepts multi-commit ahead ancestry and monotonic main progress', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'main-pin-state-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const env = baseEnv(S1, {
    GITHUB_ACTIONS: 'true',
    RUNNER_TEMP: temp,
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
  });
  let head = S2;
  const gh = ([, path]) => {
    if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
      return { ref: 'refs/heads/main', object: { sha: head } };
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S2}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S2, 'ahead', 2);
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S3}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S3, 'ahead', 2);
    }
    if (
      path === `repos/tutur3u/platform/compare/${S2}...${S3}?per_page=1&page=2`
    ) {
      return comparePayload(S2, S3, 'ahead', 1);
    }
    throw new Error(`Unexpected path ${path}`);
  };
  const git = (args) => {
    assert.deepEqual(args, ['rev-parse', 'HEAD']);
    return `${S1}\n`;
  };
  assert.deepEqual(requireMainDispatchPin(env, S1, gh, { git }), {
    source: S1,
    mainHead: S2,
  });
  head = S3;
  assert.deepEqual(requireMainDispatchPin(env, S1, gh, { git }), {
    source: S1,
    mainHead: S3,
  });
});

test('requireMainDispatchPin refuses an off-main SHA (diverged or behind)', () => {
  for (const status of ['diverged', 'behind']) {
    const gh = ([, path]) => {
      if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
        return { ref: 'refs/heads/main', object: { sha: S2 } };
      }
      return comparePayload(OFF, S2, status);
    };
    assert.throws(
      () => requireMainDispatchPin(baseEnv(OFF), OFF, gh, { head: OFF }),
      /not reachable from refs\/heads\/main/u
    );
  }
});

test('requireMainDispatchPin refuses force-pushed main even when source remains an ancestor', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'main-pin-rewrite-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const env = baseEnv(S1, {
    GITHUB_ACTIONS: 'true',
    RUNNER_TEMP: temp,
    GITHUB_RUN_ID: '77',
    GITHUB_RUN_ATTEMPT: '1',
  });
  let head = S2;
  const gh = ([, path]) => {
    if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
      return { ref: 'refs/heads/main', object: { sha: head } };
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S2}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S2, 'ahead', 1);
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S3}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S3, 'ahead', 1);
    }
    if (
      path === `repos/tutur3u/platform/compare/${S2}...${S3}?per_page=1&page=2`
    ) {
      return comparePayload(S2, S3, 'diverged');
    }
    throw new Error(`Unexpected path ${path}`);
  };
  const git = () => `${S1}\n`;
  requireMainDispatchPin(env, S1, gh, { git });
  head = S3;
  assert.throws(
    () => requireMainDispatchPin(env, S1, gh, { git }),
    /Main was rewritten after dispatch/u
  );
});

test('requireMainDispatchPin refuses checkout mismatch and API errors (fail closed)', () => {
  assert.throws(
    () =>
      requireMainDispatchPin(
        baseEnv(S1),
        S1,
        () => ({ ref: 'refs/heads/main', object: { sha: S1 } }),
        { head: S2 }
      ),
    /Checkout differs/u
  );
  assert.throws(
    () =>
      requireMainDispatchPin(
        baseEnv(S1),
        S1,
        () => {
          throw new Error('502 Bad Gateway');
        },
        { head: S1 }
      ),
    /502 Bad Gateway/u
  );
  assert.throws(
    () =>
      requireMainDispatchPin(
        baseEnv(S1),
        S1,
        ([, path]) => {
          if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
            return { ref: 'refs/heads/main', object: { sha: S2 } };
          }
          return { message: 'Not Found' };
        },
        { head: S1 }
      ),
    /compare API error/u
  );
});

test('assertNoNewerRelease refuses an older SHA after a newer release is current', () => {
  const gh = ([, path]) => {
    if (
      path === `repos/tutur3u/platform/compare/${S2}...${S1}?per_page=1&page=2`
    ) {
      return comparePayload(S2, S1, 'behind');
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S2}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S2, 'ahead', 1);
    }
    throw new Error(`Unexpected path ${path}`);
  };
  assert.throws(
    () => assertNoNewerRelease({ source: S1, currentSha: S2, gh }),
    /newer release is already current/u
  );
  assert.doesNotThrow(() =>
    assertNoNewerRelease({ source: S2, currentSha: S1, gh })
  );
  assert.doesNotThrow(() =>
    assertNoNewerRelease({ source: S2, currentSha: S2, gh })
  );
  assert.doesNotThrow(() =>
    assertNoNewerRelease({ source: S2, currentSha: null, gh })
  );
  assert.throws(
    () => assertNoNewerRelease({ source: S2, currentSha: 'not-a-sha', gh }),
    /Current production SHA is invalid/u
  );
  assert.throws(
    () => assertNoNewerRelease({ source: S2, currentSha: '', gh }),
    /Current production SHA is invalid/u
  );
});

test('assertGitHubCompareAncestor rejects tampered compare summaries', () => {
  const valid = comparePayload(S1, S2, 'ahead', 1);
  assert.doesNotThrow(() => assertGitHubCompareAncestor(valid, S1, S2));
  for (const broken of [
    { ...valid, behind_by: 1 },
    { ...valid, status: 'diverged' },
    { ...valid, merge_base_commit: { sha: OFF } },
    { ...valid, base_commit: { sha: OFF } },
    { ...valid, total_commits: 2 },
    { ...valid, files: [{ filename: 'a' }] },
    { ...valid, commits: [{ sha: S2 }] },
    { ...valid, error: 'rate limited' },
  ]) {
    assert.throws(() => assertGitHubCompareAncestor(broken, S1, S2));
  }
});

test('assertProductionGitRef accepts main ancestors and rejects off-main or rewritten main in real Git', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'git-main-pin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remoteDir = join(root, 'remote.git');
  const workDir = join(root, 'work');
  const runGit = (cwd, ...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  runGit(root, 'init', '--bare', '-q', remoteDir);
  runGit(root, 'init', '-qb', 'main', workDir);
  const commit = (message) => {
    runGit(
      workDir,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--allow-empty',
      '-qm',
      message
    );
    return runGit(workDir, 'rev-parse', 'HEAD');
  };

  const c1 = commit('first');
  const c2 = commit('second');
  const c3 = commit('third');
  runGit(workDir, 'push', '-q', remoteDir, 'HEAD:refs/heads/main');
  runGit(workDir, 'checkout', '-qb', 'side', c1);
  const offMain = commit('off-main');
  const remoteUrl = `file://${remoteDir}`;
  const pinEnv = {
    GITHUB_ACTIONS: 'true',
    RUNNER_TEMP: root,
    GITHUB_RUN_ID: '1',
    GITHUB_RUN_ATTEMPT: '1',
  };

  assert.deepEqual(
    assertProductionGitRef(c1, undefined, 'main', {
      remote: remoteUrl,
      env: pinEnv,
    }),
    { sha: c1, mainHead: c3 }
  );
  assert.deepEqual(
    assertProductionGitRef(c3, undefined, 'main', {
      remote: remoteUrl,
      env: pinEnv,
    }),
    { sha: c3, mainHead: c3 }
  );
  assert.throws(
    () =>
      assertProductionGitRef(offMain, undefined, 'main', {
        remote: remoteUrl,
        env: pinEnv,
      }),
    /not reachable from refs\/heads\/main/u
  );

  // Force-push main to an alternate history still descended from c1, dropping c3.
  runGit(workDir, 'push', '-qf', remoteDir, `${offMain}:refs/heads/main`);
  assert.throws(
    () =>
      assertProductionGitRef(c1, undefined, 'main', {
        remote: remoteUrl,
        previousMainHead: c3,
        env: pinEnv,
      }),
    /Main was rewritten after dispatch/u
  );

  // Production branch retains exact-tip pinning.
  runGit(workDir, 'push', '-q', remoteDir, `${c2}:refs/heads/production`);
  assert.throws(
    () =>
      assertProductionGitRef(c1, undefined, 'production', {
        remote: remoteUrl,
        env: pinEnv,
      }),
    /Production ref changed before write/u
  );
});

test('satellite checkCurrentProduction accepts main ancestors and fails closed on off-main or API error', async () => {
  const env = {
    ...baseEnv(S1),
    INDEPENDENT_RELEASE: 'true',
    SOURCE_SHA: S1,
    GITHUB_TOKEN: 'synthetic-token',
  };
  const okFetcher = async (url) => {
    if (url.endsWith('/git/ref/heads/main')) {
      return Response.json({ ref: 'refs/heads/main', object: { sha: S2 } });
    }
    if (url.endsWith(`/compare/${S1}...${S2}?per_page=1&page=2`)) {
      return Response.json(comparePayload(S1, S2, 'ahead', 1));
    }
    return new Response('', { status: 404 });
  };
  await assert.doesNotReject(() =>
    checkCurrentProduction(env, okFetcher, { head: S1 })
  );

  const divergedFetcher = async (url) => {
    if (url.endsWith('/git/ref/heads/main')) {
      return Response.json({ ref: 'refs/heads/main', object: { sha: S2 } });
    }
    return Response.json(comparePayload(S1, S2, 'diverged'));
  };
  await assert.rejects(
    () => checkCurrentProduction(env, divergedFetcher, { head: S1 }),
    /not reachable from refs\/heads\/main/u
  );

  const errorFetcher = async (url) => {
    if (url.endsWith('/git/ref/heads/main')) {
      return Response.json({ ref: 'refs/heads/main', object: { sha: S2 } });
    }
    return new Response('', { status: 500 });
  };
  await assert.rejects(
    () => checkCurrentProduction(env, errorFetcher, { head: S1 }),
    /Cannot compare against refs\/heads\/main/u
  );
});

test('satellite checkCurrentProduction checks every main head seen since dispatch', async () => {
  const env = {
    ...baseEnv(S1),
    INDEPENDENT_RELEASE: 'true',
    SOURCE_SHA: S1,
    GITHUB_TOKEN: 'synthetic-token',
  };
  // Main is at S3; S1 and S2 are its ancestors and OFF was rewritten away.
  const fetcher = async (url) => {
    if (url.endsWith('/git/ref/heads/main')) {
      return Response.json({ ref: 'refs/heads/main', object: { sha: S3 } });
    }
    for (const base of [S1, S2]) {
      if (url.endsWith(`/compare/${base}...${S3}?per_page=1&page=2`))
        return Response.json(comparePayload(base, S3, 'ahead', 1));
    }
    if (url.endsWith(`/compare/${OFF}...${S3}?per_page=1&page=2`))
      return Response.json(comparePayload(OFF, S3, 'diverged'));
    return new Response('', { status: 404 });
  };
  await assert.doesNotReject(() =>
    checkCurrentProduction({ ...env, OBSERVED_MAIN_HEAD: S2 }, fetcher, {
      head: S1,
      previousMainHead: S2,
    })
  );
  // A head carried from plan is checked even when the caller passes another.
  await assert.rejects(
    () =>
      checkCurrentProduction({ ...env, OBSERVED_MAIN_HEAD: OFF }, fetcher, {
        head: S1,
        previousMainHead: S2,
      }),
    /Main was rewritten after dispatch/u
  );
  await assert.rejects(
    () =>
      checkCurrentProduction({ ...env, OBSERVED_MAIN_HEAD: S2 }, fetcher, {
        head: S1,
        previousMainHead: OFF,
      }),
    /Main was rewritten after dispatch/u
  );
  await assert.rejects(
    () =>
      checkCurrentProduction(env, fetcher, {
        head: S1,
        previousMainHead: 'not-a-sha',
      }),
    /Recorded main head is invalid/u
  );
});

test('checkRequestBody enables requireLatest on forward checks and omits it on recovery or rollback', () => {
  assert.deepEqual(
    checkRequestBody({
      attemptId: 'a1',
      epoch: 1,
      intent: null,
      recovery: false,
      env: {},
    }),
    { grant: { attemptId: 'a1', epoch: 1 }, requireLatest: true }
  );
  assert.deepEqual(
    checkRequestBody({
      attemptId: 'a1',
      epoch: 1,
      intent: { operation: 'upload', requestId: 'r1' },
      recovery: false,
      env: {},
    }),
    {
      grant: { attemptId: 'a1', epoch: 1 },
      satelliteWrite: { operation: 'upload', requestId: 'r1' },
      requireLatest: true,
    }
  );
  assert.deepEqual(
    checkRequestBody({
      attemptId: 'a1',
      epoch: 1,
      intent: { operation: 'rollback', requestId: 'r2' },
      recovery: false,
      env: {},
    }),
    {
      grant: { attemptId: 'a1', epoch: 1 },
      satelliteWrite: { operation: 'rollback', requestId: 'r2' },
    }
  );
  assert.deepEqual(
    checkRequestBody({
      attemptId: 'a1',
      epoch: 1,
      intent: null,
      recovery: true,
      env: {},
    }),
    { grant: { attemptId: 'a1', epoch: 1 } }
  );
  assert.deepEqual(
    checkRequestBody({
      attemptId: 'a1',
      epoch: 1,
      intent: null,
      recovery: false,
      env: { DC_RECOVERY: 'true' },
    }),
    { grant: { attemptId: 'a1', epoch: 1 } }
  );
});

test('cross-job OBSERVED_MAIN_HEAD refuses rewritten main and malformed values', (t) => {
  const rewrittenGh = ([, path]) => {
    if (path === 'repos/tutur3u/platform/git/ref/heads/main') {
      return { ref: 'refs/heads/main', object: { sha: S3 } };
    }
    if (
      path === `repos/tutur3u/platform/compare/${S1}...${S3}?per_page=1&page=2`
    ) {
      return comparePayload(S1, S3, 'ahead', 1);
    }
    if (
      path === `repos/tutur3u/platform/compare/${S2}...${S3}?per_page=1&page=2`
    ) {
      return comparePayload(S2, S3, 'diverged');
    }
    throw new Error(`Unexpected path ${path}`);
  };
  assert.throws(
    () =>
      requireMainDispatchPin(
        baseEnv(S1, { OBSERVED_MAIN_HEAD: S2 }),
        S1,
        rewrittenGh,
        { head: S1 }
      ),
    /Main was rewritten after dispatch/u
  );
  assert.throws(
    () =>
      requireMainDispatchPin(
        baseEnv(S1, { OBSERVED_MAIN_HEAD: 'not-a-sha' }),
        S1,
        () => ({ ref: 'refs/heads/main', object: { sha: S1 } }),
        { head: S1 }
      ),
    /Recorded main head is invalid/u
  );

  const root = mkdtempSync(join(tmpdir(), 'git-cross-job-pin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remoteDir = join(root, 'remote.git');
  const workDir = join(root, 'work');
  const runGit = (cwd, ...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  runGit(root, 'init', '--bare', '-q', remoteDir);
  runGit(root, 'init', '-qb', 'main', workDir);
  const commit = (message) => {
    runGit(
      workDir,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--allow-empty',
      '-qm',
      message
    );
    return runGit(workDir, 'rev-parse', 'HEAD');
  };
  const c1 = commit('first');
  const c2 = commit('second');
  runGit(workDir, 'push', '-q', remoteDir, 'HEAD:refs/heads/main');
  runGit(workDir, 'checkout', '-qb', 'rewritten', c1);
  const c3 = commit('rewritten-tip');
  runGit(workDir, 'push', '-qf', remoteDir, `${c3}:refs/heads/main`);
  const remoteUrl = `file://${remoteDir}`;

  assert.throws(
    () =>
      assertProductionGitRef(c1, undefined, 'main', {
        remote: remoteUrl,
        env: { OBSERVED_MAIN_HEAD: c2 },
      }),
    /Main was rewritten after dispatch/u
  );
  assert.throws(
    () =>
      assertProductionGitRef(c1, undefined, 'main', {
        remote: remoteUrl,
        env: { OBSERVED_MAIN_HEAD: 'bad-sha' },
      }),
    /Recorded main head is invalid/u
  );
});
