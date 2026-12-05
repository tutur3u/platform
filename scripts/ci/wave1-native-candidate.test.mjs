import assert from 'node:assert/strict';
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
  activeSha,
  digestHex,
  foreignId,
  mailPostAbuseGuardResources,
  mailPreAbuseGuardResources,
  makeActiveVersion,
  makeCandidateVersion,
  makeRestoredReceipt,
  orphanId,
  priorSha,
  safeCandidateInput,
  setupWithRolledBackCandidate,
} from './wave1-native-candidate-test-helper.mjs';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import { newId, oldId, sha } from './wave1-native-production-test-helper.mjs';
import { minimizePublicationReceipt } from './wave1-native-publication-receipt.mjs';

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

test('end-to-end retry checks a minimized confirmed restore and inactive candidate', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    projectReceipt: minimizePublicationReceipt,
  });
  const result = await p.run({ fetcher: customFetcher });
  assert.equal(result.state, 'accepted-private');
  assert.deepEqual(result.inactiveCandidateIds, [orphanId]);
  assert.equal(p.state.writes, 1);
});

test('end-to-end minimized restore with a different rollback split blocks replay', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    projectReceipt: minimizePublicationReceipt,
    mutateReceipt: (record) => {
      record.rollback.versions[0].version_id = foreignId;
    },
  });
  await assert.rejects(
    p.run({ fetcher: customFetcher }),
    /no longer matches the serving baseline/u
  );
  assert.equal(p.state.writes, 0);
});

test('minimized never-staged evidence still requires candidate absence from all deployments', () => {
  const input = safeCandidateInput();
  const raw = input.restoredContext.receipt;
  raw.state = 'uploaded_never_staged';
  raw.moduleCompare = { state: 'failed', error: 'opaque fixture response' };
  raw.neverStaged = { state: 'proven', interrupted: 'module-compare-failed' };
  input.restoredContext.receipt = minimizePublicationReceipt(raw);
  assert.deepEqual(assertInactiveCandidatesSafe(input), [orphanId]);

  input.deployments.push({
    versions: [{ version_id: orphanId, percentage: 0 }],
  });
  assert.throws(() => assertInactiveCandidatesSafe(input), /was staged/u);
});

test('end-to-end preflight accepts Mail rolled-back candidate with admitted ABUSE_GUARD delta over older active version', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    app: 'mail',
    sameSha: false,
    activeResources: mailPreAbuseGuardResources(),
    candidateResources: mailPostAbuseGuardResources({
      serviceEnvironment: 'production',
    }),
  });
  const result = await p.run({ fetcher: customFetcher });
  assert.equal(result.state, 'accepted-private');
  assert.equal(result.versionId, newId);
  assert.deepEqual(result.inactiveCandidateIds, [orphanId]);
  assert.equal(p.state.writes, 1);
});

test('end-to-end preflight refuses Mail rolled-back candidate with undeclared binding delta before any upload', async (t) => {
  const { p, customFetcher } = setupWithRolledBackCandidate(t, {
    app: 'mail',
    sameSha: false,
    activeResources: mailPreAbuseGuardResources(),
    candidateResources: mailPostAbuseGuardResources(),
    mutateCandidate: (c) => {
      c.resources.bindings.push({ name: 'ROGUE_SECRET', type: 'secret_text' });
    },
  });
  await assert.rejects(
    p.run({ fetcher: customFetcher }),
    /binding parity failed/
  );
  assert.equal(p.state.writes, 0);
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
