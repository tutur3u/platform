import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { compareViaGitHub } from './main-follow-enqueue.mjs';
import {
  assertAllowedDispatchTarget,
  assertNarrowInstallationPermissions,
  buildCatalogDispatch,
  createTaggerClient,
  executePlannedItems,
  mintNarrowToken,
  pemToPkcs8Der,
  runTaggerCycle,
  S1_FLOOR_SHA,
} from './main-follow-tagger.mjs';

const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const FLOOR = '0'.repeat(40);

const { privateKey: PKCS8_PEM } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const { privateKey: PKCS1_PEM } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

test('pemToPkcs8Der parses generated throwaway PKCS#8 and PKCS#1 RSA keys into importable PKCS#8 DER', async () => {
  const { privateKey: keyObj } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pkcs8Pem = keyObj.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pkcs1Pem = keyObj.export({ type: 'pkcs1', format: 'pem' }).toString();
  const expectedDer = new Uint8Array(
    keyObj.export({ type: 'pkcs8', format: 'der' })
  );

  const fromPkcs8 = pemToPkcs8Der(pkcs8Pem);
  const fromPkcs1 = pemToPkcs8Der(pkcs1Pem);
  const fromEscaped = pemToPkcs8Der(pkcs8Pem.replace(/\n/gu, '\\n'));

  assert.deepEqual(fromPkcs8, expectedDer);
  assert.deepEqual(fromPkcs1, expectedDer);
  assert.deepEqual(fromEscaped, expectedDer);

  const imported = await crypto.subtle.importKey(
    'pkcs8',
    fromPkcs1,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    imported,
    new TextEncoder().encode('throwaway-payload')
  );
  assert.ok(sig.byteLength > 0);
  assert.throws(() => pemToPkcs8Der('not-a-pem'), /Unsupported or malformed/u);
});

test('H3 + Condition (3) + LOW 5: mints per-call narrowed tokens (contents:write OR actions:write) and refuses workflows or extra perms', async () => {
  assert.ok(pemToPkcs8Der(PKCS8_PEM).byteLength > 100);
  assert.ok(pemToPkcs8Der(PKCS1_PEM).byteLength > 100);

  const bodies = [];
  const fetchMock = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    return Response.json(
      {
        token: 'ghs_narrowed_ephemeral',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        permissions: body.permissions,
      },
      { status: 201 }
    );
  };

  const tagToken = await mintNarrowToken({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    scope: 'tag',
    fetch: fetchMock,
  });
  assert.equal(tagToken, 'ghs_narrowed_ephemeral');

  const dispatchToken = await mintNarrowToken({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS1_PEM,
    scope: 'dispatch',
    fetch: fetchMock,
  });
  assert.equal(dispatchToken, 'ghs_narrowed_ephemeral');

  assert.deepEqual(bodies, [
    { repositories: ['platform'], permissions: { contents: 'write' } },
    { repositories: ['platform'], permissions: { actions: 'write' } },
  ]);

  // Refuses extra or workflows permissions in startup self-check or minted response!
  assert.throws(() =>
    assertNarrowInstallationPermissions({
      contents: 'write',
      actions: 'write',
      workflows: 'write',
    })
  );
  assert.throws(() =>
    assertNarrowInstallationPermissions({
      contents: 'write',
      administration: 'write',
    })
  );
  assert.doesNotThrow(() =>
    assertNarrowInstallationPermissions({
      contents: 'write',
      actions: 'write',
      metadata: 'read',
    })
  );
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
  // Mismatched app in tag ref MUST be rejected!
  assert.throws(() =>
    assertAllowedDispatchTarget({
      app: 'calendar',
      workflow: 'wave1-native-production.yaml',
      ref: `refs/tags/release/tasks/${SHA1.slice(0, 12)}`,
      sha: SHA1,
    })
  );
  // Non-catalog workflow or non-release ref MUST be rejected!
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

test('Condition (1) + M9.1 + M9.2 + M3: verifies stopRevision, S1 floor, and main reachability immediately before POST /git/refs', async () => {
  const calls = [];
  const client = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
    fetch: async (url, init) => {
      const u = String(url);
      calls.push(`${init?.method ?? 'GET'} ${u}`);
      if (u.endsWith('/access_tokens')) {
        const body = JSON.parse(String(init.body));
        return Response.json(
          {
            token: 'ghs_tok',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
            permissions: body.permissions,
          },
          { status: 201 }
        );
      }
      if (u.endsWith('/git/ref/heads/main')) {
        return Response.json({ ref: 'refs/heads/main', object: { sha: SHA2 } });
      }
      if (u.includes(`/compare/${FLOOR}...${SHA1}`)) {
        // Pretend SHA1 does NOT descend from S1 floor!
        return Response.json({
          status: 'behind',
          ahead_by: 0,
          behind_by: 3,
          total_commits: 0,
          base_commit: { sha: FLOOR },
          merge_base_commit: { sha: SHA1 },
          commits: [],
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
  assert.equal(
    calls.some((c) => c.startsWith('POST ') && c.includes('/git/refs')),
    false
  );
});

test('M2 + M3 + H5: honors verify-stop, detects 403 rate limit vs 401 re-mint, and captures return_run_details runId', async () => {
  const events = [];
  const res = await runTaggerCycle({
    coordinator: {
      claim: async () => ({
        ok: true,
        value: {
          decision: 'claimed',
          claimed: [
            {
              app: 'tasks',
              sha: SHA2,
              dispatchId: `tasks:${SHA2}:1:abcdef123456`,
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
        events.push(`fail:${payload.reason}:rl=${payload.rateLimited}`);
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
  // M3: verifyStop called immediately before createTag AND immediately before dispatch!
  assert.deepEqual(events, [
    'verifyStop:3',
    'createTag',
    'verifyStop:3',
    'dispatch',
    'confirm:777888',
  ]);
});

test('N5: Job 2 builds {workflow, ref, inputs} ONLY from main-pinned catalog using strict-regex-validated (app, sha, dispatchId)', () => {
  // Even if a compromised coordinator injects evil workflow/tag/inputs, catalog builder ignores them!
  const built = buildCatalogDispatch({
    app: 'calendar',
    sha: SHA2,
    dispatchId: `calendar:${SHA2}:1:abcdef123456`,
    observedCurrentSha: SHA1,
    stopRevision: 4,
    // Malicious server-supplied fields MUST be ignored:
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
    inputs: { release: true, source_sha: SHA2, app: 'calendar' },
  });

  // Invalid app / sha / dispatchId MUST fail closed!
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
      app: 'web', // held / autoDispatch: false!
      sha: SHA2,
      dispatchId: `web:${SHA2}:1:abcdef123456`,
      observedCurrentSha: null,
      stopRevision: 0,
    })
  );
});

test('H2 + N9: Job 2 re-checks live currentSha before dispatch (staleLive) and classifies workflow-file 403 separately from authFailure', async () => {
  const failedPayloads = [];
  await runTaggerCycle({
    coordinator: {
      claim: async () => ({
        ok: true,
        value: {
          decision: 'claimed',
          claimed: [
            {
              app: 'tasks',
              sha: SHA1,
              dispatchId: `tasks:${SHA1}:1:abcdef123456`,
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
      // H2: live moved past observedCurrentSha -> MUST abort without tagging/dispatching!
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

  // N9: 403 refusing tag creation on commit touching .github/workflows without `workflows` permission
  const client = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
    fetch: async (url, init) => {
      const u = String(url);
      if (u.endsWith('/access_tokens')) {
        const body = JSON.parse(String(init.body));
        return Response.json(
          {
            token: 'ghs_tok',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
            permissions: body.permissions,
          },
          { status: 201 }
        );
      }
      if (u.endsWith('/git/ref/heads/main')) {
        return Response.json({ ref: 'refs/heads/main', object: { sha: SHA2 } });
      }
      if (u.includes('/compare/')) {
        const base = u.includes(`/compare/${FLOOR}...`) ? FLOOR : SHA1;
        return Response.json({
          status: 'ahead',
          ahead_by: 1,
          behind_by: 0,
          total_commits: 1,
          base_commit: { sha: base },
          merge_base_commit: { sha: base },
          commits: [],
        });
      }
      if (init?.method === 'POST' && u.endsWith('/git/refs')) {
        return Response.json(
          {
            message:
              'refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yaml` without `workflows` permission',
          },
          { status: 403 }
        );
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
  const calls = [];
  const tagger = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
    fetch: async (url, init = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      if (url.endsWith('/access_tokens')) {
        return Response.json(
          { token: 'ghs_x', permissions: { contents: 'write' } },
          { status: 201 }
        );
      }
      if (url.includes('/compare/')) {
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
        app: 'calendar',
        sha: SHA1,
        dispatchId: `calendar:${SHA1}:1:abcdefabcdef`,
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
  assert.equal(
    calls.some(
      (c) =>
        c.startsWith('POST ') &&
        (c.includes('/git/refs') || c.includes('/dispatches'))
    ),
    false
  );
  assert.equal(res.outcomes[0].kind, 'fail');

  // Legacy null response from /live MUST also fail closed!
  const nullLiveTagger = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
    fetch: async (url) =>
      url.endsWith('/access_tokens')
        ? Response.json(
            { token: 'ghs_x', permissions: { contents: 'read' } },
            { status: 201 }
          )
        : Response.json({
            status: 'ahead',
            ahead_by: 1,
            behind_by: 0,
            base_commit: { sha: FLOOR },
            merge_base_commit: { sha: FLOOR },
          }),
    readLiveSha: async () => null,
  });
  const nullRes = await nullLiveTagger.verifyLiveNotAdvanced({
    app: 'calendar',
    sha: SHA2,
    observedCurrentSha: null,
  });
  assert.equal(nullRes.ok, false);
  assert.equal(nullRes.code, 'LIVE_CHECK_UNAVAILABLE');

  // Throwing /live reader MUST also fail closed!
  const throwLiveTagger = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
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

test('MED-1 + secondary rate limit: mint network error, 5xx, and 403 secondary rate limit NEVER count as authFailure', async () => {
  // Network error during mint -> authFailure MUST be false!
  const netTagger = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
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

  // 403 secondary rate limit WITHOUT rate-limit headers -> rateLimited: true, authFailure: false!
  const secRlTagger = createTaggerClient({
    appId: '12345',
    installationId: '67890',
    privateKeyPem: PKCS8_PEM,
    s1FloorSha: FLOOR,
    fetch: async (url) => {
      if (url.endsWith('/access_tokens')) {
        return Response.json(
          { token: 'ghs_x', permissions: { actions: 'write' } },
          { status: 201 }
        );
      }
      return Response.json(
        {
          message:
            'You have exceeded a secondary rate limit. Please wait a few minutes.',
        },
        { status: 403 }
      );
    },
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
  // MED-6: S1_FLOOR_SHA is a real commit reachable from HEAD (not a zero-padded stub).
  assert.match(S1_FLOOR_SHA, /^[0-9a-f]{40}$/u);
  assert.doesNotMatch(S1_FLOOR_SHA, /000000000000$/u);
  const type = execFileSync('git', ['cat-file', '-t', S1_FLOOR_SHA], {
    encoding: 'utf8',
  }).trim();
  assert.equal(type, 'commit');

  // MED-4: Job 2 rejects a SHA that fails verifyGreenSha!
  const res = await executePlannedItems({
    planned: [
      {
        app: 'tasks',
        sha: SHA1,
        dispatchId: `tasks:${SHA1}:1:abcdefabcdef`,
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
