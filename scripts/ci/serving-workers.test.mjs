import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CANDIDATE,
  ENABLED,
  harness,
  LIVE,
  noSleep,
  OTHER,
  REHEARSAL,
  SERVING,
  SHA,
  servingOnly,
} from './serving-workers.fixture.mjs';
import {
  SERVING_WORKERS,
  admission,
  buildCommit,
  buildIdentityProblem,
  compareProbe,
  htmlAssets,
  plan,
  publish,
  sameVersions,
  sourceDecision,
  withRetry,
} from './serving-workers.mjs';

test('the stop fence, credentials and policy each stop publication', () => {
  assert.equal(admission('learn', ENABLED, undefined), undefined);
  assert.match(
    admission('learn', { ...ENABLED, SERVING_WORKERS_PUBLICATION: 'disabled' }),
    /not enabled/
  );
  assert.match(
    admission('learn', { ...ENABLED, CLOUDFLARE_API_TOKEN: '' }),
    /credentials/
  );
  assert.match(admission('learn', ENABLED, 'held: review'), /held: review/);
});

test('publication only fast-forwards the live build', () => {
  assert.equal(sourceDecision(SHA, SHA, () => true).action, 'skip');
  assert.equal(sourceDecision(LIVE, SHA, () => true).action, 'publish');
  assert.equal(sourceDecision(LIVE, SHA, () => false).action, 'refuse');
  assert.equal(sourceDecision(null, SHA, () => true).action, 'refuse');
});

test('parsing helpers read HTML, build-info and deployments', () => {
  assert.deepEqual(
    htmlAssets(
      '<link href="/learn/assets/a.css"><script src="/learn/assets/b.js"></script><a href="/x">'
    ),
    ['/learn/assets/a.css', '/learn/assets/b.js']
  );
  assert.equal(buildCommit(JSON.stringify({ commit: SHA })), SHA);
  assert.equal(buildCommit('<html>'), null);
  const a = { version_id: SERVING, percentage: 100 };
  const b = { version_id: CANDIDATE, percentage: 0 };
  assert.ok(sameVersions([a, b], [b, a]));
  assert.ok(!sameVersions([a], [a, b]));
});

test('probe comparison requires the serving status and redirect', () => {
  assert.equal(compareProbe({ status: 200 }, { status: 200 }), undefined);
  assert.match(compareProbe({ status: 404 }, { status: 200 }), /differs/);
  assert.match(
    compareProbe(
      { status: 307, location: '/a' },
      { status: 307, location: '/b' }
    ),
    /redirect/
  );
  assert.match(compareProbe({ status: 503 }, { status: 503 }), /candidate 503/);
});

test('retries are bounded', async () => {
  let calls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        calls += 1;
        throw new Error('down');
      },
      { attempts: 3, sleep: noSleep }
    ),
    /down/
  );
  assert.equal(calls, 3);
});

test('every serving worker declares an artifact, archive and app origin', () => {
  // apps/admin builds the tuturuuu-infrastructure Worker.
  const workerNames = { admin: 'tuturuuu-infrastructure' };
  for (const [app, config] of Object.entries(SERVING_WORKERS)) {
    assert.equal(config.worker, workerNames[app] ?? `tuturuuu-${app}`);
    assert.match(config.artifact(SHA), new RegExp(SHA));
    assert.ok(
      config.origins.some((origin) =>
        [`https://tuturuuu.com/${app}`, `https://${app}.tuturuuu.com`].includes(
          origin
        )
      ),
      app
    );
  }
});

test('plan lists every app whose public build is not the source', async () => {
  // Each build-info names its own app: the Worker name without `tuturuuu-`.
  const appName = (url) =>
    Object.values(SERVING_WORKERS)
      .find(({ origins }) => url.startsWith(`${origins[0]}/`))
      .worker.slice('tuturuuu-'.length);
  const fetchImpl = async (url) =>
    new Response(
      JSON.stringify({
        appName: appName(url),
        commitHash: url.includes('learn') ? SHA : LIVE,
      })
    );
  const stale = await plan(SHA, { fetchImpl, sleep: noSleep });
  assert.deepEqual(
    stale.sort(),
    Object.keys(SERVING_WORKERS)
      .filter((app) => app !== 'learn')
      .sort()
  );
});

test('a scoped plan only probes the selected Worker', async () => {
  const probes = [];
  const stale = await plan(SHA, {
    only: 'learn',
    fetchImpl: async (url) => {
      probes.push(url);
      return new Response(JSON.stringify({ commitHash: LIVE }));
    },
    sleep: noSleep,
  });
  assert.deepEqual(stale, ['learn']);
  assert.deepEqual(probes, [
    `${SERVING_WORKERS.learn.origins[0]}/api/build-info`,
  ]);
});

test('publish stages at 0%, smokes, then assigns 100% with expect-current', async () => {
  const { state, out, options } = harness();
  const receipt = await publish('learn', SHA, out, options);
  assert.equal(receipt.outcome, 'published');
  assert.equal(receipt.rollbackVersion, SERVING);
  assert.deepEqual(state.writes, [
    [
      { version_id: SERVING, percentage: 100 },
      { version_id: CANDIDATE, percentage: 0 },
    ],
    servingOnly,
    [{ version_id: CANDIDATE, percentage: 100 }],
  ]);
});

test('a smoke mismatch unstages the candidate', async () => {
  const { state, out, options } = harness({ smokeStatus: 500 });
  await assert.rejects(publish('learn', SHA, out, options), /smoke failed/);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a smoke exception still unstages the candidate', async () => {
  const { state, out, options } = harness({ smokeThrows: true });
  await assert.rejects(publish('learn', SHA, out, options), /edge unreachable/);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a failed assignment restores the captured serving version', async () => {
  const { state, out, options } = harness({ assignThrows: true });
  await assert.rejects(publish('learn', SHA, out, options), /did not serve/);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('cron triggers must already match the live schedules', async () => {
  const { state, out, options } = harness({
    crons: ['17 * * * *'],
    liveCrons: [],
    output: { worker: 'tuturuuu-roadmap' },
    appName: 'roadmap',
  });
  await assert.rejects(publish('roadmap', SHA, out, options), /schedules/);
  assert.equal(state.writes.length, 0);
});

test('a live build already at the source is recorded as current', async () => {
  const { state, out, options } = harness();
  const fetchImpl = options.fetchImpl;
  const receipt = await publish('learn', SHA, out, {
    ...options,
    fetchImpl: async (url, init) =>
      url.endsWith('/api/build-info')
        ? Response.json({ appName: 'learn', commitHash: SHA })
        : fetchImpl(url, init),
  });
  assert.equal(receipt.outcome, 'current');
  assert.equal(state.writes.length, 0);
});

test('a disabled stop fence makes no Cloudflare call', async () => {
  const { state, out, options } = harness();
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      env: { ...ENABLED, SERVING_WORKERS_PUBLICATION: '' },
    }),
    /not enabled/
  );
  assert.equal(state.writes.length, 0);
});

test('the smoke waits for the override to reach the staged candidate', async () => {
  const { state, out, options } = harness({ overrideLag: 2 });
  const receipt = await publish('learn', SHA, out, options);
  assert.equal(receipt.outcome, 'published');
  assert.ok(state.lag >= 3);
});

test('a stage write whose response fails is still unstaged', async () => {
  const { state, out, options } = harness({ stageFails: true });
  await assert.rejects(publish('learn', SHA, out, options), /Cloudflare 503/);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a failed assignment never overwrites another writer', async () => {
  const { state, out, options } = harness({
    assignThrows: true,
    otherWriter: true,
  });
  await assert.rejects(publish('learn', SHA, out, options), /did not serve/);
  assert.deepEqual(state.deployment.versions, [
    { version_id: OTHER, percentage: 100 },
  ]);
});

test('a write is trusted only once it reads back as the active deployment', async () => {
  // The fake answers a write with its id alone, so every publish here reads
  // the staged and restored deployments back. Broken variant: another writer
  // lands between the write and the read-back; nothing is assigned or undone.
  const { state, out, options } = harness({ strayWriter: true });
  await assert.rejects(
    publish('learn', SHA, out, options),
    /not the active one/
  );
  assert.deepEqual(state.deployment.versions, [
    { version_id: OTHER, percentage: 100 },
  ]);
  assert.equal(state.writes.length, 1);
});

test('a read-back waits out a listing that lags the write', async () => {
  const { state, out, options } = harness({ listingLag: 2 });
  const receipt = await publish('learn', SHA, out, options);
  assert.equal(receipt.outcome, 'published');
  assert.deepEqual(state.deployment.versions, [
    { version_id: CANDIDATE, percentage: 100 },
  ]);
  // Broken variant: a listing that never shows the write stops the publish.
  const never = harness({ listingLag: Number.POSITIVE_INFINITY });
  await assert.rejects(
    publish('learn', SHA, never.out, never.options),
    /is not the active one \(d0\)/
  );
});

test('an ACKed supersede replaces exactly the named off-branch live build', () => {
  assert.deepEqual(
    sourceDecision(LIVE, SHA, () => false, LIVE),
    {
      action: 'publish',
      superseded: LIVE,
    }
  );
  assert.equal(sourceDecision(LIVE, SHA, () => false, SHA).action, 'refuse');
  assert.equal(sourceDecision(LIVE, SHA, () => false, '').action, 'refuse');
});

test('a candidate built without PLATFORM_BUILD_* is refused', () => {
  assert.equal(
    buildIdentityProblem(JSON.stringify({ commitHash: SHA })),
    undefined
  );
  assert.equal(
    buildIdentityProblem(
      JSON.stringify({ environment: 'production', refName: 'production' })
    ),
    undefined
  );
  assert.match(
    buildIdentityProblem(JSON.stringify({ environment: 'local' })),
    /environment is local/
  );
  assert.match(
    buildIdentityProblem(
      JSON.stringify({ environment: 'production', refName: 'local' })
    ),
    /refName is local/
  );
});

test('a local-identity candidate fails the smoke and serving is restored', async () => {
  const { state, out, options } = harness({
    candidateInfo: { environment: 'local', refName: 'local' },
  });
  await assert.rejects(
    publish('learn', SHA, out, options),
    /environment is local/
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('rehearse stops after the 0% smoke without moving traffic', async () => {
  const { state, out, options } = harness();
  const receipt = await publish('learn', SHA, out, {
    ...options,
    env: REHEARSAL,
    mode: 'rehearse',
  });
  assert.equal(receipt.outcome, 'rehearsed');
  assert.equal(receipt.latestIsNotServing, true);
  assert.deepEqual(state.writes, [
    [
      { version_id: SERVING, percentage: 100 },
      { version_id: CANDIDATE, percentage: 0 },
    ],
    servingOnly,
  ]);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a rehearsal smoke failure restores serving and retains the failure receipt', async () => {
  const { state, out, options } = harness({ smokeStatus: 500 });
  const receiptPath = path.join(out, 'learn-serving-publication.json');
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      env: REHEARSAL,
      mode: 'rehearse',
      receiptPath,
    }),
    /smoke failed/
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
  assert.equal(state.writes.length, 2);
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.mode, 'rehearse');
  assert.equal(receipt.outcome, 'failed');
  assert.equal(receipt.rollbackVersion, SERVING);
  assert.ok(receipt.steps.some(({ step }) => step === 'restored'));
});

test('cross-mode, missing-credential and supersede requests stop before provider access', async () => {
  const { out, options } = harness();
  const unexpected = () => assert.fail('provider must not be called');
  const run = (overrides) =>
    publish('learn', SHA, out, {
      ...options,
      fetchImpl: unexpected,
      exec: unexpected,
      ...overrides,
    });
  await assert.rejects(run({ env: REHEARSAL }), /not enabled/);
  await assert.rejects(run({ mode: 'rehearse' }), /not rehearse/);
  await assert.rejects(
    run({
      mode: 'rehearse',
      env: { ...REHEARSAL, CLOUDFLARE_API_TOKEN: '' },
    }),
    /credentials/
  );
  await assert.rejects(
    run({ mode: 'rehearse', env: REHEARSAL, supersede: LIVE }),
    /cannot supersede/
  );
});

test('the v2 receipt carries the preimage, artifact and run identity', async () => {
  const { out, options } = harness();
  const receipt = await publish('learn', SHA, out, {
    ...options,
    artifact: { name: 'learn-cutover-production-x', sha256: 'f'.repeat(64) },
    run: { id: '1', attempt: '1', event: 'push' },
  });
  assert.equal(receipt.schema, 2);
  assert.equal(receipt.preimage.servingVersion, SERVING);
  assert.equal(receipt.preimage.liveBuild, LIVE);
  assert.equal(receipt.preimage.deploymentId, 'd0');
  assert.equal(receipt.artifact.sha256, 'f'.repeat(64));
  assert.equal(receipt.latestIsNotServing, false);
  assert.equal(receipt.buildIdentity.commitHash, SHA);
});

test('an unknown mode is refused before any write', async () => {
  const { state, out, options } = harness();
  await assert.rejects(
    publish('learn', SHA, out, { ...options, mode: 'promote' }),
    /Unknown publication mode/
  );
  assert.deepEqual(state.writes, []);
});

test('supersede never replaces a live build that already contains the source', () => {
  // live is a newer descendant of the source: not an ancestor of it, but the
  // source is an ancestor of live.
  const isAncestor = (a, b) => a === SHA && b === LIVE;
  assert.equal(sourceDecision(LIVE, SHA, isAncestor, LIVE).action, 'refuse');
});

test('a durable stop before assignment leaves the original version serving', async () => {
  const { state, out, options } = harness();
  let reads = 0;
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      checkAdmission: async () => {
        if (++reads === 4) throw new Error('stop fence closed');
      },
    }),
    /stop fence closed/
  );
  assert.equal(state.writes.length, 2);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('failed restoration leaves an uncertain receipt with rollback identity', async () => {
  const { state, out, options } = harness({ smokeStatus: 500 });
  const receiptPath = path.join(out, 'failed-restore.json');
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      receiptPath,
      fetchImpl: async (url, init) => {
        if (
          init?.method === 'POST' &&
          JSON.parse(init.body).versions.length === 1
        ) {
          return Response.json({ success: false }, { status: 400 });
        }
        return options.fetchImpl(url, init);
      },
    }),
    /smoke failed/
  );
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.outcome, 'uncertain');
  assert.equal(receipt.rollbackVersion, SERVING);
  assert.equal(state.writes.length, 1);
});

test('the satellite check refuses a public origin that names another build', async () => {
  const { state, out, options } = harness();
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      requireMatchingOrigin: true,
      fetchImpl: async (url, init) => {
        if (url.endsWith(`/versions/${SERVING}`)) {
          return Response.json({
            success: true,
            result: { annotations: { 'workers/message': SHA } },
          });
        }
        return options.fetchImpl(url, init);
      },
    }),
    /origin does not prove the active Worker/
  );
  assert.deepEqual(state.writes, []);
});

test('an uncertain stage write is reconciled without replay on a fenced publish', async () => {
  const { state, out, options } = harness({ stageFails: true });
  await assert.rejects(
    publish('learn', SHA, out, { ...options, checkAdmission: async () => {} }),
    /Cloudflare 503/
  );
  assert.equal(state.writes.length, 2);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('the final satellite deployment read fails on the first provider error', async () => {
  for (const upload of [true, false]) {
    const { state, out, options } = harness();
    let boundaryReads = 0;
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        checkAdmission: async () => {},
        guardPublisherWrites: true,
        uploadGate: upload
          ? async (_args, { verifyDeployment }) => {
              await verifyDeployment();
              assert.fail('a failed read must prevent upload');
            }
          : undefined,
        fetchImpl: async (url, init) => {
          if (init?.cache === 'no-store' && url.endsWith('/deployments')) {
            boundaryReads += 1;
            assert.equal(init.redirect, 'error');
            assert.equal(init.signal.aborted, false);
            return new Response('', { status: 503 });
          }
          return options.fetchImpl(url, init);
        },
      }),
      /Cloudflare 503/
    );
    assert.equal(boundaryReads, 1);
    assert.deepEqual(state.writes, []);
  }
});

test('a failed public verification restores the captured version after main advances', async () => {
  const { state, out, options } = harness();
  let mainAdvanced = false;
  const recoveries = [];
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      guardPublisherWrites: true,
      checkAdmission: async () => {
        if (mainAdvanced) throw new Error('main advanced');
      },
      checkRecovery: async (intent) => {
        if (intent) recoveries.push(intent);
      },
      fetchImpl: async (url, init) => {
        if (
          !init?.headers?.['Cloudflare-Workers-Version-Overrides'] &&
          url.endsWith('/api/build-info') &&
          state.deployment.versions[0].version_id === CANDIDATE
        ) {
          mainAdvanced = true;
          return Response.json({ appName: 'learn', commitHash: LIVE });
        }
        return options.fetchImpl(url, init);
      },
    }),
    /Public origin does not serve the assigned build/
  );
  assert.ok(mainAdvanced);
  assert.ok(
    recoveries.some(
      ({ operation, baselineVersion }) =>
        operation === 'rollback' && baselineVersion === SERVING
    )
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a build output without the candidate stamp or a seal is refused before upload', async () => {
  for (const [output, error] of [
    [{ stampSha: null }, /not stamped with x-tuturuuu-worker-version/],
    [{ stampSha: LIVE }, /not stamped with x-tuturuuu-worker-version/],
    [{ worker: 'tuturuuu-web' }, /for tuturuuu-learn at/],
    [{ seal: false }, /no sealed assets/],
  ]) {
    const { state, out, options } = harness({ output });
    let uploads = 0;
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        exec: (...args) => {
          uploads += 1;
          return options.exec(...args);
        },
      }),
      error
    );
    assert.equal(uploads, 0);
    assert.deepEqual(state.writes, []);
  }
});

test('requireMatchingOrigin accepts only an explicitly pinned hand-uploaded baseline and records it', async () => {
  const { out, options } = harness();
  const baseConfig = {
    ...SERVING_WORKERS.learn,
    probes: [''],
  };
  // Without a handUploadedBaseline, a version message lacking the live SHA is refused.
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      requireMatchingOrigin: true,
      config: baseConfig,
    }),
    /does not prove the active Worker version/
  );

  // Wrong commit or wrong versionId or missing reason are all refused.
  for (const handUploadedBaseline of [
    { commit: OTHER, reason: 'wrong commit' },
    { commit: LIVE, versionId: CANDIDATE, reason: 'wrong serving version' },
    { commit: LIVE, reason: '   ' },
  ]) {
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        requireMatchingOrigin: true,
        config: { ...baseConfig, handUploadedBaseline },
      }),
      /does not prove the active Worker version/
    );
  }

  // Exact pinned baseline succeeds and records an auditable receipt step.
  const accepted = await publish('learn', SHA, out, {
    ...options,
    requireMatchingOrigin: true,
    config: {
      ...baseConfig,
      handUploadedBaseline: {
        commit: LIVE,
        versionId: SERVING,
        reason: 'First publish replacing hand-uploaded Worker',
      },
    },
  });
  assert.equal(accepted.outcome, 'published');
  assert.deepEqual(
    accepted.steps.find(
      (step) => step.step === 'hand-uploaded-baseline-accepted'
    )?.live,
    LIVE
  );
  assert.equal(
    accepted.steps.find(
      (step) => step.step === 'hand-uploaded-baseline-accepted'
    )?.servingVersion,
    SERVING
  );
});
