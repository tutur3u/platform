import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareViaGitHub } from './main-follow-enqueue.mjs';
import {
  assertAllowedDispatchTarget,
  buildCatalogDispatch,
  checkLocalGitAncestor,
  createTaggerClient,
  EXPECTED_DEPLOY_KEY_FINGERPRINT,
  executePlannedItems,
  GITHUB_SSH_HOST_KEYS,
  pushReleaseTagViaSsh,
  runTaggerCycle,
  S1_FLOOR_SHA,
  verifyDeployKeyFingerprint,
} from './main-follow-tagger.mjs';

const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const FLOOR = '0'.repeat(40);
const DUMMY_KEY = 'stub-deploy-key';

function makeThrowawaySshKey() {
  const dir = mkdtempSync(join(tmpdir(), 'mf-test-keygen-'));
  const keyPath = join(dir, 'id_ed25519');
  try {
    execFileSync(
      'ssh-keygen',
      ['-t', 'ed25519', '-N', '', '-C', 'test-throwaway', '-f', keyPath],
      { stdio: ['ignore', 'ignore', 'ignore'] }
    );
    const keyPem = readFileSync(keyPath, 'utf8');
    const fpOut = execFileSync('ssh-keygen', ['-lf', keyPath, '-E', 'sha256'], {
      encoding: 'utf8',
    });
    const fingerprint = /\b(SHA256:[A-Za-z0-9+/=]+)\b/u.exec(fpOut)?.[1];
    assert.ok(fingerprint, 'Expected ssh-keygen SHA256 fingerprint');
    return { keyPem, fingerprint };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('SSH deploy key custody: verifies SHA256 fingerprint, cleans up temp files, and enforces pinned known_hosts + non-force refspec', () => {
  const { keyPem, fingerprint } = makeThrowawaySshKey();
  assert.match(EXPECTED_DEPLOY_KEY_FINGERPRINT, /^SHA256:[A-Za-z0-9+/=]+$/u);
  assert.ok(
    GITHUB_SSH_HOST_KEYS.some((line) =>
      line.startsWith('github.com ssh-ed25519 ')
    )
  );

  // Valid key matching expected fingerprint succeeds
  const checked = verifyDeployKeyFingerprint({
    deployKey: keyPem,
    expectedFingerprint: fingerprint,
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.fingerprint, fingerprint);

  // Mismatched fingerprint fails closed
  assert.throws(
    () =>
      verifyDeployKeyFingerprint({
        deployKey: keyPem,
        expectedFingerprint: EXPECTED_DEPLOY_KEY_FINGERPRINT,
      }),
    /DEPLOY_KEY_FINGERPRINT_MISMATCH/u
  );
  // Malformed or missing key fails closed
  assert.throws(
    () =>
      verifyDeployKeyFingerprint({
        deployKey: 'not-a-valid-ssh-key',
        expectedFingerprint: null,
      }),
    /DEPLOY_KEY_INVALID/u
  );

  // pushReleaseTagViaSsh passes StrictHostKeyChecking=yes, IdentitiesOnly=yes,
  // UserKnownHostsFile with pinned GitHub keys, no key material in argv, and
  // cleans up the temporary SSH directory afterwards.
  let observedPushCmd = null;
  let observedEnv = null;
  let tempDirSeen = null;
  const pushOk = pushReleaseTagViaSsh({
    deployKey: keyPem,
    sha: SHA1,
    tagRef: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
    execFileSync: (bin, args, opts) => {
      if (args[0] === 'cat-file') return '';
      if (args[0] === 'push') {
        observedPushCmd = [bin, ...args];
        observedEnv = opts.env;
        tempDirSeen = opts.env.HOME;
        assert.ok(existsSync(join(tempDirSeen, 'id_key')));
        assert.ok(existsSync(join(tempDirSeen, 'known_hosts')));
        return '';
      }
      throw new Error(`Unexpected command: ${bin} ${args.join(' ')}`);
    },
  });
  assert.equal(pushOk.ok, true);
  assert.deepEqual(observedPushCmd, [
    'git',
    'push',
    '--no-verify',
    '--atomic',
    'git@github.com:tutur3u/platform.git',
    `${SHA1}:refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
  ]);
  assert.match(observedEnv.GIT_SSH_COMMAND, /-F \/dev\/null/u);
  assert.match(
    observedEnv.GIT_SSH_COMMAND,
    /GlobalKnownHostsFile=\/dev\/null/u
  );
  assert.match(observedEnv.GIT_SSH_COMMAND, /StrictHostKeyChecking=yes/u);
  assert.match(observedEnv.GIT_SSH_COMMAND, /IdentitiesOnly=yes/u);
  assert.match(observedEnv.GIT_SSH_COMMAND, /UserKnownHostsFile=/u);
  assert.equal(observedEnv.GIT_TERMINAL_PROMPT, '0');
  assert.equal(observedPushCmd.join(' ').includes(keyPem.slice(0, 20)), false);
  assert.equal(existsSync(tempDirSeen), false, 'Temp SSH dir must be removed');

  // Classifies already-exists vs SSH auth error vs workflow refusal cleanly
  const mkErr = (stderr) => {
    const err = new Error('git push failed');
    err.stderr = stderr;
    return err;
  };
  const existsRes = pushReleaseTagViaSsh({
    deployKey: keyPem,
    sha: SHA1,
    tagRef: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
    execFileSync: (_b, args) => {
      if (args[0] === 'cat-file') return '';
      throw mkErr('! [rejected] tag already exists in the remote');
    },
  });
  assert.equal(existsRes.ok, false);
  assert.equal(existsRes.alreadyExists, true);
  assert.equal(existsRes.authFailure, false);

  const authRes = pushReleaseTagViaSsh({
    deployKey: keyPem,
    sha: SHA1,
    tagRef: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
    execFileSync: (_b, args) => {
      if (args[0] === 'cat-file') return '';
      throw mkErr('git@github.com: Permission denied (publickey).');
    },
  });
  assert.equal(authRes.ok, false);
  assert.equal(authRes.authFailure, true);
  assert.equal(authRes.code, 'SSH_AUTH_FAILED');

  // Disallowed branch or force refspec fails closed before running git
  assert.throws(
    () =>
      pushReleaseTagViaSsh({
        deployKey: keyPem,
        sha: SHA1,
        tagRef: 'refs/heads/main',
        execFileSync: () => {
          throw new Error('must not exec git');
        },
      }),
    /Disallowed SSH tag ref/u
  );
});

test('Local full-checkout git merge-base --is-ancestor verifies S1 floor and HEAD ancestry', () => {
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const forward = checkLocalGitAncestor({ base: S1_FLOOR_SHA, head: headSha });
  assert.deepEqual(forward, { known: true, ancestor: true });
  if (headSha !== S1_FLOOR_SHA) {
    const reverse = checkLocalGitAncestor({
      base: headSha,
      head: S1_FLOOR_SHA,
    });
    assert.deepEqual(reverse, { known: true, ancestor: false });
  }
  const missing = checkLocalGitAncestor({ base: SHA1, head: headSha });
  assert.deepEqual(missing, { known: false, ancestor: false });
});

test('Condition (4) + M9.4: allowlists catalog workflows and exact same-app refs/tags/release/<app>/<sha12> only', () => {
  assert.doesNotThrow(() =>
    assertAllowedDispatchTarget({
      app: 'calendar',
      workflow: 'wave1-native-production.yaml',
      ref: `refs/tags/release/calendar/${SHA1.slice(0, 12)}`,
      sha: SHA1,
    })
  );
  assert.throws(() =>
    assertAllowedDispatchTarget({
      app: 'calendar',
      workflow: 'wave1-native-production.yaml',
      ref: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
      sha: SHA1,
    })
  );
  assert.throws(() =>
    assertAllowedDispatchTarget({
      app: 'calendar',
      workflow: 'evil.yaml',
      ref: `refs/tags/release/calendar/${SHA1.slice(0, 12)}`,
      sha: SHA1,
    })
  );
  assert.throws(() =>
    assertAllowedDispatchTarget({
      app: 'calendar',
      workflow: 'wave1-native-production.yaml',
      ref: 'refs/heads/feature',
      sha: SHA1,
    })
  );
});

test('Condition (1) + M9.1 + M9.2 + idempotent tag peel: enforces S1 floor and main reachability before SSH push', async () => {
  let pushCount = 0;
  const client = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    pushTag: async () => {
      pushCount += 1;
      return { ok: true };
    },
    fetch: async (url) => {
      const u = String(url);
      if (u.endsWith('/git/ref/heads/main')) {
        return Response.json({ ref: 'refs/heads/main', object: { sha: SHA2 } });
      }
      if (u.includes(`/compare/${FLOOR}...${SHA1}`)) {
        return Response.json({
          status: 'behind',
          ahead_by: 0,
          behind_by: 3,
          base_commit: { sha: FLOOR },
          merge_base_commit: { sha: SHA1 },
        });
      }
      return Response.json({ message: 'unexpected' }, { status: 500 });
    },
  });

  const belowFloor = await client.createReleaseTag({
    app: 'tasks',
    sha: SHA1,
    tagRef: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
  });
  assert.equal(belowFloor.ok, false);
  assert.equal(belowFloor.code, 'BELOW_S1_FLOOR');
  assert.equal(pushCount, 0);

  // Idempotent existing tag pointing to exact SHA succeeds; mismatched SHA fails
  const idempClient = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: async () => ({ known: true, ancestor: true }),
    pushTag: async () => ({
      ok: false,
      alreadyExists: true,
      code: 'TAG_ALREADY_EXISTS',
    }),
    fetch: async (url) => {
      const u = String(url);
      if (u.endsWith('/git/ref/heads/main')) {
        return Response.json({ ref: 'refs/heads/main', object: { sha: SHA2 } });
      }
      if (u.endsWith(`/git/ref/tags/release/tasks/${SHA1.slice(0, 12)}`)) {
        return Response.json({ object: { type: 'commit', sha: SHA1 } });
      }
      if (u.endsWith(`/git/ref/tags/release/calendar/${SHA1.slice(0, 12)}`)) {
        return Response.json({ object: { type: 'commit', sha: SHA2 } });
      }
      return Response.json({}, { status: 404 });
    },
  });
  assert.equal(
    (
      await idempClient.createReleaseTag({
        app: 'tasks',
        sha: SHA1,
        tagRef: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
      })
    ).ok,
    true
  );
  const mismatch = await idempClient.createReleaseTag({
    app: 'calendar',
    sha: SHA1,
    tagRef: `refs/tags/release/calendar/${SHA1.slice(0, 12)}`,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'TAG_SHA_MISMATCH');
});

test('M2 + M3 + H5: honors verify-stop and dispatches via GITHUB_TOKEN with return_run_details runId', async () => {
  const events = [];
  const res = await runTaggerCycle({
    coordinator: {
      claim: async () => ({
        ok: true,
        value: {
          decision: 'claimed',
          claimed: [
            {
              app: 'roadmap',
              sha: SHA2,
              dispatchId: `roadmap:${SHA2}:1:abcdef123456`,
              observedCurrentSha: null,
              stopRevision: 3,
            },
          ],
        },
      }),
      verifyStop: async (payload) => {
        events.push(`verifyStop:${payload.stopRevision}`);
        return { ok: true, value: { allowed: true } };
      },
      confirm: async (payload) => {
        events.push(`confirm:${payload.runId}`);
        return { ok: true, value: { applied: true } };
      },
      fail: async (payload) => {
        events.push(`fail:${payload.reason}`);
        return { ok: true, value: { applied: true } };
      },
    },
    tagger: {
      selfCheck: async () => ({ ok: true }),
      createReleaseTag: async () => {
        events.push('createTag');
        return { ok: true };
      },
      dispatchWorkflow: async () => {
        events.push('dispatch');
        return { ok: true, runId: 777888 };
      },
    },
  });

  assert.equal(res.dispatched, 1);
  assert.deepEqual(events, [
    'verifyStop:3',
    'createTag',
    'verifyStop:3',
    'dispatch',
    'confirm:777888',
  ]);
});

test('N5: Job 2 builds {workflow, ref, inputs} ONLY from main-pinned catalog using strict-regex-validated claim fields', () => {
  const built = buildCatalogDispatch({
    app: 'calendar',
    sha: SHA2,
    dispatchId: `calendar:${SHA2}:1:abcdef123456`,
    observedCurrentSha: SHA1,
    stopRevision: 4,
    workflow: 'evil.yaml',
    tag: 'refs/heads/main',
    inputs: { supersede: '999', rollback: true },
  });
  assert.deepEqual(built, {
    app: 'calendar',
    sha: SHA2,
    dispatchId: `calendar:${SHA2}:1:abcdef123456`,
    observedCurrentSha: SHA1,
    stopRevision: 4,
    workflow: 'wave1-native-production.yaml',
    tag: `refs/tags/release/calendar/${SHA2.slice(0, 12)}`,
    inputs: {
      release: true,
      source_sha: SHA2,
      app: 'calendar',
      observed_current_sha: SHA1,
    },
  });

  assert.throws(() =>
    buildCatalogDispatch({
      app: 'calendar; rm -rf /',
      sha: SHA2,
      dispatchId: `calendar:${SHA2}:1:abcdef123456`,
      observedCurrentSha: null,
      stopRevision: 0,
    })
  );
  assert.throws(() =>
    buildCatalogDispatch({
      app: 'web',
      sha: SHA2,
      dispatchId: `web:${SHA2}:1:abcdef123456`,
      observedCurrentSha: null,
      stopRevision: 0,
    })
  );
});

test('H2 + N9: Job 2 re-checks live currentSha before dispatch (staleLive) and classifies workflow-file refusals separately from authFailure', async () => {
  const failedPayloads = [];
  await runTaggerCycle({
    coordinator: {
      claim: async () => ({
        ok: true,
        value: {
          decision: 'claimed',
          claimed: [
            {
              app: 'roadmap',
              sha: SHA1,
              dispatchId: `roadmap:${SHA1}:1:abcdef123456`,
              observedCurrentSha: FLOOR,
              stopRevision: 1,
            },
          ],
        },
      }),
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
      confirm: async () => ({ ok: true, value: { applied: true } }),
      fail: async (p) => {
        failedPayloads.push(p);
        return { ok: true, value: { applied: true } };
      },
    },
    tagger: {
      selfCheck: async () => ({ ok: true }),
      verifyLiveNotAdvanced: async () => ({
        ok: false,
        code: 'STALE_LIVE_SHA',
        staleLive: true,
      }),
      createReleaseTag: async () => {
        throw new Error('must not create tag when live already advanced');
      },
      dispatchWorkflow: async () => {
        throw new Error('must not dispatch when live already advanced');
      },
    },
  });
  assert.equal(failedPayloads.length, 1);
  assert.equal(failedPayloads[0].staleLive, true);
  assert.equal(failedPayloads[0].authFailure, false);

  const client = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: async () => ({ known: true, ancestor: true }),
    pushTag: async () => ({
      ok: false,
      code: 'WORKFLOW_PERMISSION_REFUSED',
      workflowPermissionRefused: true,
      authFailure: false,
      rateLimited: false,
    }),
    fetch: async (url) => {
      if (String(url).endsWith('/git/ref/heads/main')) {
        return Response.json({ ref: 'refs/heads/main', object: { sha: SHA2 } });
      }
      return Response.json({ message: 'unexpected' }, { status: 500 });
    },
  });
  const wfRefused = await client.createReleaseTag({
    app: 'tasks',
    sha: SHA1,
    tagRef: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
  });
  assert.equal(wfRefused.ok, false);
  assert.equal(wfRefused.workflowPermissionRefused, true);
  assert.equal(wfRefused.authFailure, false);
  assert.equal(wfRefused.rateLimited, false);
});

test('HIGH-1 repro: verifyLiveNotAdvanced FAILS CLOSED when /live is unavailable and compares against observedCurrentSha', async () => {
  let pushCalls = 0;
  let dispatchCalls = 0;
  const tagger = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    pushTag: async () => {
      pushCalls += 1;
      return { ok: true };
    },
    fetch: async (url, init = {}) => {
      if (init.method === 'POST' && String(url).includes('/dispatches')) {
        dispatchCalls += 1;
      }
      if (String(url).includes('/compare/')) {
        return Response.json({
          status: 'behind',
          ahead_by: 0,
          behind_by: 4,
          base_commit: { sha: SHA2 },
          merge_base_commit: { sha: SHA1 },
        });
      }
      return Response.json({}, { status: 201 });
    },
    readLiveSha: async () => ({ ok: false, code: 'HTTP_503' }),
  });
  const res = await executePlannedItems({
    planned: [
      {
        app: 'roadmap',
        sha: SHA1,
        dispatchId: `roadmap:${SHA1}:1:abcdefabcdef`,
        observedCurrentSha: SHA2,
        stopRevision: 0,
      },
    ],
    coordinator: {
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
    },
    tagger,
    log: () => {},
  });
  assert.equal(res.dispatched, 0);
  assert.equal(pushCalls, 0);
  assert.equal(dispatchCalls, 0);
  assert.equal(res.outcomes[0].kind, 'fail');
  assert.equal(res.outcomes[0].payload.reason, 'OBSERVED_LIVE_AT_OR_AHEAD');

  const nullLiveTagger = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    fetch: async () => Response.json({}, { status: 200 }),
    readLiveSha: async () => null,
  });
  const nullRes = await nullLiveTagger.verifyLiveNotAdvanced({
    app: 'calendar',
    sha: SHA2,
    observedCurrentSha: null,
  });
  assert.equal(nullRes.ok, false);
  assert.equal(nullRes.code, 'LIVE_CHECK_UNAVAILABLE');

  const throwLiveTagger = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    fetch: async () => {
      throw new Error('should not fetch');
    },
    readLiveSha: async () => {
      throw new Error('socket hangup');
    },
  });
  const throwRes = await throwLiveTagger.verifyLiveNotAdvanced({
    app: 'calendar',
    sha: SHA2,
    observedCurrentSha: null,
  });
  assert.equal(throwRes.ok, false);
  assert.equal(throwRes.code, 'LIVE_CHECK_UNAVAILABLE');
});

test('MED-1 + secondary rate limit: network error and 403 secondary rate limit NEVER count as authFailure', async () => {
  const netTagger = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    fetch: async () => {
      throw new TypeError('fetch failed');
    },
  });
  const netRes = await netTagger.dispatchWorkflow({
    app: 'calendar',
    workflow: 'wave1-native-production.yaml',
    ref: `refs/tags/release/calendar/${SHA1.slice(0, 12)}`,
    sha: SHA1,
    inputs: { release: true, source_sha: SHA1, app: 'calendar' },
  });
  assert.equal(netRes.ok, false);
  assert.equal(netRes.authFailure, false);

  const secRlTagger = createTaggerClient({
    deployKey: DUMMY_KEY,
    githubToken: 'ghs_actions_write',
    s1FloorSha: FLOOR,
    checkLocalAncestor: null,
    fetch: async () =>
      Response.json(
        {
          message:
            'You have exceeded a secondary rate limit. Please wait a few minutes.',
        },
        { status: 403 }
      ),
  });
  const rlRes = await secRlTagger.dispatchWorkflow({
    app: 'calendar',
    workflow: 'wave1-native-production.yaml',
    ref: `refs/tags/release/calendar/${SHA1.slice(0, 12)}`,
    sha: SHA1,
    inputs: { release: true, source_sha: SHA1, app: 'calendar' },
  });
  assert.equal(rlRes.ok, false);
  assert.equal(rlRes.rateLimited, true);
  assert.equal(rlRes.authFailure, false);
});

test('MED-4 + MED-6: Job 2 rejects non-green SHA and S1_FLOOR_SHA is a real main commit (no placeholder)', async () => {
  assert.match(S1_FLOOR_SHA, /^[0-9a-f]{40}$/u);
  assert.doesNotMatch(S1_FLOOR_SHA, /000000000000$/u);
  const type = execFileSync('git', ['cat-file', '-t', S1_FLOOR_SHA], {
    encoding: 'utf8',
  }).trim();
  assert.equal(type, 'commit');

  const res = await executePlannedItems({
    planned: [
      {
        app: 'roadmap',
        sha: SHA1,
        dispatchId: `roadmap:${SHA1}:1:abcdefabcdef`,
        observedCurrentSha: null,
        stopRevision: 0,
      },
    ],
    newestGreenSha: SHA2,
    coordinator: {
      verifyStop: async () => ({ ok: true, value: { allowed: true } }),
    },
    tagger: {
      verifyLiveNotAdvanced: async () => ({ ok: true }),
      verifyGreenSha: async () => ({ ok: false, code: 'SHA_NOT_GREEN' }),
      createReleaseTag: async () => {
        throw new Error('must not tag unverified SHA');
      },
      dispatchWorkflow: async () => {
        throw new Error('must not dispatch unverified SHA');
      },
    },
    log: () => {},
  });
  assert.equal(res.dispatched, 0);
  assert.equal(res.outcomes[0].payload.reason, 'SHA_NOT_GREEN');
});

test('MED-2: compareViaGitHub returns unknown (never diverged) on API/network/403 errors', () => {
  const errGh = () => {
    throw new Error('HTTP 403 secondary rate limit');
  };
  assert.equal(compareViaGitHub(SHA1, SHA2, errGh), 'unknown');
  const msgGh = () => ({ message: 'Not Found' });
  assert.equal(compareViaGitHub(SHA1, SHA2, msgGh), 'unknown');
  const divGh = () => ({
    status: 'diverged',
    ahead_by: 1,
    behind_by: 1,
    merge_base_commit: { sha: FLOOR },
  });
  assert.equal(compareViaGitHub(SHA1, SHA2, divGh), 'diverged');
});
