import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  MESSAGE,
  TAG,
  TRIGGER,
  assertCandidateParity,
  assertInactiveCandidatesSafe,
  bindingMap,
} from './wave1-native-candidate.mjs';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import {
  newId,
  oldId,
  setup,
  sha,
} from './wave1-native-production-test-helper.mjs';

const activeSha = 'e'.repeat(40);
const priorSha = 'f'.repeat(40);
const digestHex = 'c'.repeat(64);
const orphanId = 'd3333333-3333-3333-3333-333333333333';
const foreignId = 'f4444444-4444-4444-4444-444444444444';

function baseResources() {
  return {
    bindings: [
      { name: 'ASSETS', type: 'assets' },
      {
        name: 'TUTURUUU_SERVICE_NAME',
        type: 'plain_text',
        text: 'tuturuuu-mail',
      },
      {
        name: 'ABUSE_GUARD',
        type: 'service',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
      { name: 'SUPABASE_SECRET_KEY', type: 'secret_text' },
    ],
    script: {
      etag: 'etag-active',
      handlers: ['fetch'],
      last_deployed_from: 'api',
    },
    script_runtime: {
      compatibility_date: '2026-10-19',
      compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
      usage_model: 'standard',
      limits: {},
    },
  };
}

function makeActiveVersion(overrides = {}) {
  return {
    id: oldId,
    number: 10,
    annotations: { [MESSAGE]: activeSha },
    resources: baseResources(),
    ...overrides,
  };
}

function makeCandidateVersion(overrides = {}) {
  const resources = structuredClone(baseResources());
  resources.script.etag = 'etag-candidate';
  resources.script.last_deployed_from = 'cli';
  return {
    id: orphanId,
    number: 11,
    annotations: {
      [MESSAGE]: sha,
      [TAG]: digestHex,
      [TRIGGER]: 'version_upload',
    },
    resources,
    ...overrides,
  };
}

function makeRestoredReceipt(overrides = {}) {
  return {
    schema: 1,
    app: 'mail',
    worker: 'tuturuuu-mail',
    sha,
    digest: digestHex,
    versionId: orphanId,
    state: 'rolled-back',
    runId: '123',
    runAttempt: '1',
    servingSha: activeSha,
    rollback: {
      id: 'a0000000-0000-0000-0000-000000000001',
      versions: [{ version_id: oldId, percentage: 100 }],
    },
    moduleCompare: {
      uploaded: 94,
      expected: 94,
      onlySealed: [],
      onlyUploaded: [],
      duplicates: [],
      state: 'match',
    },
    ...overrides,
  };
}

function zipReceipt(app, receipt) {
  return execFileSync('python3', [
    '-I',
    '-c',
    `import io,sys,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,'w') as z:z.writestr(${JSON.stringify(`${app}-production-publication.json`)},${JSON.stringify(JSON.stringify(receipt))})
sys.stdout.buffer.write(b.getvalue())`,
  ]);
}

function safeCandidateInput(overrides = {}) {
  return {
    deployments: [{ versions: [{ version_id: oldId, percentage: 100 }] }],
    observedVersions: [makeCandidateVersion(), makeActiveVersion()],
    matches: [orphanId],
    sha,
    digest: digestHex,
    app: 'mail',
    worker: 'tuturuuu-mail',
    rollback: { versions: [{ version_id: oldId, percentage: 100 }] },
    restoredContext: {
      receipt: makeRestoredReceipt(),
      run: { id: 123, head_sha: sha },
      job: { run_attempt: 1 },
    },
    activeSha,
    ...overrides,
  };
}

test('inactive rolled-back candidate with exact provenance and parity is accepted', () => {
  assert.deepEqual(assertInactiveCandidatesSafe(safeCandidateInput()), [
    orphanId,
  ]);
});

for (const state of [
  'rolled-back',
  'smoke-failed',
  'stage-failed',
  'switch-failed',
]) {
  test(`verified ${state} receipt with matching moduleCompare permits inactive candidate`, () => {
    const verified = assertInactiveCandidatesSafe(
      safeCandidateInput({
        restoredContext: {
          receipt: makeRestoredReceipt({ state }),
          run: { id: 123, head_sha: sha },
          job: { run_attempt: 1 },
        },
      })
    );
    assert.deepEqual(verified, [orphanId]);
  });
}

for (const [label, mutate, pattern] of [
  [
    'missing triggered_by annotation',
    (c) => {
      delete c.annotations[TRIGGER];
    },
    /annotations differ/,
  ],
  [
    'wrong triggered_by annotation',
    (c) => {
      c.annotations[TRIGGER] = 'deployment';
    },
    /trigger differs/,
  ],
  [
    'extra annotation key',
    (c) => {
      c.annotations['workers/extra'] = '1';
    },
    /annotations differ/,
  ],
  [
    'non-hex tag digest',
    (c) => {
      c.annotations[TAG] = 'not-a-digest';
    },
    /digest invalid/,
  ],
  [
    'candidate matches active SHA',
    (c) => {
      c.annotations[MESSAGE] = activeSha;
    },
    /source SHA differs|matches active source SHA/,
  ],
  [
    'candidate number not newer than active',
    (c) => {
      c.number = 10;
    },
    /newer than active/,
  ],
  [
    'unexpected extra plain_text binding',
    (c) => {
      c.resources.bindings.push({
        name: 'ROGUE_VAR',
        type: 'plain_text',
        text: 'evil',
      });
    },
    /binding parity failed/,
  ],
  [
    'unexpected secret binding added',
    (c) => {
      c.resources.bindings.push({
        name: 'EXTRA_SECRET',
        type: 'secret_text',
      });
    },
    /binding parity failed/,
  ],
  [
    'changed service binding',
    (c) => {
      c.resources.bindings.find((b) => b.name === 'ABUSE_GUARD').service =
        'rogue-worker';
    },
    /binding parity failed/,
  ],
  [
    'drifted compatibility_date',
    (c) => {
      c.resources.script_runtime.compatibility_date = '2026-11-01';
    },
    /runtime parity failed/,
  ],
  [
    'unexpected script handler added',
    (c) => {
      c.resources.script.handlers.push('scheduled');
    },
    /script parity failed/,
  ],
  [
    'unexpected non-ESM module entry present on candidate',
    (c) => {
      c.resources.modules = [
        { name: 'index.js', content_type: 'application/javascript+module' },
        { name: 'rogue.wasm', content_type: 'application/wasm' },
      ];
    },
    /unexpected module entry/,
  ],
]) {
  test(`inactive candidate parity refuses ${label}`, () => {
    const activeVersion = makeActiveVersion();
    const candidate = makeCandidateVersion();
    mutate(candidate);
    assert.throws(
      () =>
        assertCandidateParity({
          activeVersion,
          candidate,
          expectedSha: sha,
          expectedDigest: digestHex,
          activeSha,
        }),
      pattern
    );
  });
}

test('orphan with module-mismatch receipt or failed moduleCompare is refused', () => {
  const activeVersion = makeActiveVersion();
  const candidate = makeCandidateVersion();
  for (const override of [
    {
      state: 'module-mismatch',
      moduleCompare: {
        state: 'mismatch',
        onlySealed: ['x.js'],
        onlyUploaded: [],
        duplicates: [],
      },
    },
    {
      state: 'rolled-back',
      moduleCompare: {
        state: 'match',
        onlySealed: [],
        onlyUploaded: ['extra.js'],
        duplicates: [],
      },
    },
    { state: 'rolled-back', moduleCompare: undefined },
  ]) {
    assert.throws(
      () =>
        assertInactiveCandidatesSafe(
          safeCandidateInput({
            restoredContext: {
              receipt: makeRestoredReceipt(override),
              run: { id: 123, head_sha: sha },
              job: { run_attempt: 1 },
            },
          })
        ),
      /verified rolled-back publish|module parity/
    );
  }
});

test('active deployment drift or foreign unreceipted newer version is refused', () => {
  const foreign = makeCandidateVersion({
    id: foreignId,
    number: 12,
    annotations: {
      [MESSAGE]: priorSha,
      [TAG]: 'd'.repeat(64),
      [TRIGGER]: 'version_upload',
    },
  });
  // Active deployment split refuses.
  assert.throws(
    () =>
      assertInactiveCandidatesSafe(
        safeCandidateInput({
          deployments: [
            {
              versions: [
                { version_id: oldId, percentage: 90 },
                { version_id: orphanId, percentage: 10 },
              ],
            },
          ],
        })
      ),
    /serve one version at 100%/
  );
  // Active version drifted from rolled-back baseline refuses.
  assert.throws(
    () =>
      assertInactiveCandidatesSafe(
        safeCandidateInput({
          rollback: {
            versions: [
              {
                version_id: '22222222-2222-2222-2222-222222222222',
                percentage: 100,
              },
            ],
          },
        })
      ),
    /drifted from rolled-back candidate baseline/
  );
  // Unrecognized foreign newer version beside a valid orphan refuses.
  assert.throws(
    () =>
      assertInactiveCandidatesSafe(
        safeCandidateInput({
          observedVersions: [
            foreign,
            makeCandidateVersion(),
            makeActiveVersion(),
          ],
        })
      ),
    /Unrecognized inactive candidate/
  );
});

function setupWithRolledBackCandidate(
  t,
  { app = 'mail', sameSha = true, mutateCandidate, mutateReceipt } = {}
) {
  const p = setup(t, { app });
  const sealed = JSON.parse(
    readFileSync(join(p.appRoot, 'wave1-artifact.json'), 'utf8')
  );
  const candidateSha = sameSha ? sha : priorSha;
  const candidateDigest = sameSha ? p.digest : 'd'.repeat(64);
  const receiptObj = makeRestoredReceipt({
    app,
    worker: sealed.profile.name,
    sha: candidateSha,
    digest: candidateDigest,
    versionId: orphanId,
    runId: sameSha ? '123' : '122',
    runAttempt: '1',
  });
  if (mutateReceipt) mutateReceipt(receiptObj);
  const archive = zipReceipt(app, receiptObj);
  const activeResources = baseResources();
  const candidateResources = structuredClone(activeResources);
  candidateResources.script.etag = 'etag-orphan';
  const candidateObj = {
    id: orphanId,
    number: 11,
    annotations: {
      [MESSAGE]: candidateSha,
      [TAG]: candidateDigest,
      [TRIGGER]: 'version_upload',
    },
    resources: candidateResources,
  };
  if (mutateCandidate) mutateCandidate(candidateObj);
  p.state.ids = [orphanId, oldId];
  p.state.active = oldId;
  p.env.GITHUB_RUN_ATTEMPT = sameSha ? '2' : '1';
  if (!sameSha) p.state.prior = true;
  const origFetcher = p.fetcher;
  const customFetcher = async (url, options) => {
    if (url.startsWith('https://api.github.com/')) {
      if (url.includes('/artifacts?')) {
        const expectedName = `wave1-${app}-production-publication-${candidateSha}-${receiptObj.runId}-${receiptObj.runAttempt}`;
        return Response.json({
          total_count: 1,
          artifacts: [{ id: 77, name: expectedName, expired: false }],
        });
      }
      if (url.endsWith('/artifacts/77/zip')) {
        return new Response(null, {
          status: 302,
          headers: {
            location: 'https://fixture.blob.core.windows.net/receipt.zip',
          },
        });
      }
      if (!sameSha && url.includes('/runs?')) {
        return Response.json({
          total_count: 2,
          workflow_runs: [
            {
              id: 123,
              head_sha: sha,
              head_branch: 'production',
              run_attempt: 1,
            },
            {
              id: 122,
              head_sha: priorSha,
              head_branch: 'production',
              run_attempt: 1,
            },
          ],
        });
      }
    }
    if (url === 'https://fixture.blob.core.windows.net/receipt.zip') {
      return new Response(archive, { status: 200 });
    }
    if (url.endsWith(`/versions/${orphanId}`)) {
      return Response.json({ success: true, result: candidateObj });
    }
    if (url.endsWith(`/versions/${oldId}`)) {
      return Response.json({
        success: true,
        result: {
          id: oldId,
          number: 10,
          annotations: { [MESSAGE]: activeSha },
          resources: activeResources,
        },
      });
    }
    return origFetcher(url, options);
  };
  return { p, customFetcher };
}

test('end-to-end same-SHA retry accepts rolled-back inactive candidate and publishes fresh version', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    app: 'mail',
    sameSha: true,
  });
  const result = await p.run({ fetcher: customFetcher });
  assert.equal(result.state, 'accepted-private');
  assert.equal(result.reconciled, undefined);
  assert.equal(result.versionId, newId);
  assert.deepEqual(result.inactiveCandidateIds, [orphanId]);
  assert.equal(p.state.writes, 1);
});

test('end-to-end new-SHA push tolerates earlier rolled-back inactive candidate and publishes', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    app: 'apps',
    sameSha: false,
  });
  const appsHealthFetcher = async (url, options) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/api/build-info')) {
      const override = options.headers['Cloudflare-Workers-Version-Overrides'];
      const split = p.state.split ?? [
        { version_id: p.state.active, percentage: 100 },
      ];
      const serving = override?.includes(`"${newId}"`)
        ? newId
        : split.find(({ percentage }) => percentage === 100).version_id;
      return Response.json({
        appName: 'apps',
        commitHash: serving === newId ? sha : activeSha,
      });
    }
    return new Response('<html>apps</html>', { status: 200 });
  };
  const result = await p.run({
    fetcher: customFetcher,
    healthFetcher: appsHealthFetcher,
  });
  assert.equal(result.state, 'accepted-private');
  assert.equal(result.versionId, newId);
  assert.deepEqual(result.inactiveCandidateIds, [orphanId]);
  assert.equal(p.state.writes, 1);
});

test('end-to-end preflight refuses active route drift even with a valid rolled-back candidate', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    app: 'mail',
    sameSha: true,
  });
  p.state.attachedRoute = true;
  await assert.rejects(p.run({ fetcher: customFetcher }), /route/i);
  assert.equal(p.state.writes, 0);
});

test('end-to-end preflight refuses rolled-back inactive candidate with drifted bindings before any upload', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    app: 'mail',
    sameSha: true,
    mutateCandidate: (c) => {
      c.resources.bindings.push({
        name: 'INJECTED',
        type: 'plain_text',
        text: '1',
      });
    },
  });
  await assert.rejects(
    p.run({ fetcher: customFetcher }),
    /binding parity failed/
  );
  assert.equal(p.state.writes, 0);
});

test('missing version numbers, __proto__ duplicates, and multi-rollback chain handling', () => {
  const activeVersion = makeActiveVersion();
  const baseArgs = {
    deployments: [{ versions: [{ version_id: oldId, percentage: 100 }] }],
    matches: [],
    sha,
    digest: digestHex,
    app: 'mail',
    worker: 'tuturuuu-mail',
    rollback: { versions: [{ version_id: oldId, percentage: 100 }] },
    restoredContext: null,
    activeSha,
  };
  assert.throws(
    () =>
      assertInactiveCandidatesSafe({
        ...baseArgs,
        observedVersions: [
          makeCandidateVersion({ id: foreignId, number: undefined }),
          activeVersion,
        ],
      }),
    /Hosted version number missing/
  );
  assert.throws(
    () =>
      assertInactiveCandidatesSafe({
        ...baseArgs,
        observedVersions: [
          makeCandidateVersion(),
          makeActiveVersion({ number: undefined }),
        ],
      }),
    /Active version number missing/
  );
  assert.throws(
    () =>
      bindingMap([
        { name: '__proto__', type: 'plain_text', text: 'a' },
        { name: '__proto__', type: 'plain_text', text: 'b' },
      ]),
    /Duplicate bindings/
  );
  const chained = makeCandidateVersion({ id: foreignId, number: 12 });
  const verified = assertInactiveCandidatesSafe({
    ...baseArgs,
    observedVersions: [chained, makeCandidateVersion(), activeVersion],
    matches: [foreignId.toUpperCase(), orphanId],
    restoredContext: {
      receipt: makeRestoredReceipt({
        versionId: foreignId,
        inactiveCandidateIds: [orphanId],
      }),
      run: { id: 123, head_sha: sha },
      job: { run_attempt: 1 },
    },
  });
  assert.deepEqual(verified, [orphanId, foreignId].sort());
});

test('assertNoEarlierUpload refuses cross-app or cross-run tampered restored receipts', async () => {
  const receipt = makeRestoredReceipt({ app: 'apps', runId: '122' });
  const fetcher = async (url) => {
    if (url.includes('/jobs?')) {
      const jobs = url.includes('/123/')
        ? [
            {
              name: 'publish-mail',
              run_id: 123,
              run_attempt: 1,
              status: 'in_progress',
              steps: [{ name: uploadStepName, status: 'in_progress' }],
            },
          ]
        : [
            {
              name: 'publish-mail',
              run_id: 122,
              run_attempt: 1,
              status: 'completed',
              conclusion: 'failure',
              steps: [
                {
                  name: uploadStepName,
                  status: 'completed',
                  conclusion: 'failure',
                  started_at: '2026-10-27T00:00:00Z',
                },
              ],
            },
          ];
      return Response.json({ total_count: jobs.length, jobs });
    }
    if (url.includes('/artifacts?')) {
      return Response.json({
        total_count: 1,
        artifacts: [
          {
            id: 9,
            name: `wave1-mail-production-publication-${priorSha}-122-1`,
            expired: false,
          },
        ],
      });
    }
    return Response.json({
      total_count: 2,
      workflow_runs: [
        { id: 123, head_sha: sha, head_branch: 'production', run_attempt: 1 },
        {
          id: 122,
          head_sha: priorSha,
          head_branch: 'production',
          run_attempt: 1,
        },
      ],
    });
  };
  await assert.rejects(
    assertNoEarlierUpload({
      env: {
        GITHUB_REPOSITORY: 'fixture/repo',
        GITHUB_TOKEN: 'fixture',
        GITHUB_RUN_ID: '123',
        GITHUB_RUN_ATTEMPT: '1',
      },
      sha,
      app: 'mail',
      worker: 'tuturuuu-mail',
      rollback: { versions: [{ version_id: oldId, percentage: 100 }] },
      fetcher,
      readReceipt: async () => receipt,
    })
  );
});
