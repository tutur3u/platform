import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readWorkflow } from './workflow-yaml-test-helper.js';
import {
  auditDeployKeys,
  auditReleaseTags,
  auditRulesets,
  CREATION_RULESET_ID,
  EXPECTED_DEPLOY_KEY_ID,
  IMMUTABLE_RULESET_ID,
  MAIN_PULL_REQUEST_RULESET_ID,
  MAIN_QUEUE_RULESET_ID,
  MAIN_UPDATE_RULESET_ID,
  sshKeyFingerprint,
} from './release-tag-audit.mjs';

const S1 = 'a'.repeat(40);
const S2 = 'b'.repeat(40);
const OFF = 'd'.repeat(40);

const SAMPLE_BLOB = Buffer.from('ssh-ed25519-sample-public-key-blob');
const SAMPLE_KEY = `ssh-ed25519 ${SAMPLE_BLOB.toString('base64')} release-tagger`;
const SAMPLE_FP = `SHA256:${createHash('sha256').update(SAMPLE_BLOB).digest('base64').replace(/=+$/u, '')}`;

test('auditDeployKeys enforces exact single pinned key id and fingerprint', () => {
  const expectedTitleHash = createHash('sha256').update('writer').digest('hex');
  assert.equal(sshKeyFingerprint(SAMPLE_KEY), SAMPLE_FP);
  const sample = {
    id: EXPECTED_DEPLOY_KEY_ID,
    title: 'writer',
    enabled: true,
    read_only: false,
    key: SAMPLE_KEY,
  };
  for (const change of [
    { id: 173431124 },
    { enabled: false },
    { read_only: true },
    { title: 'previous' },
  ]) {
    assert.equal(
      auditDeployKeys([{ ...sample, ...change }], {
        expectedTitleHash,
        expectedFingerprint: SAMPLE_FP,
      }).length,
      1
    );
  }
  assert.deepEqual(
    auditDeployKeys(
      [
        {
          id: EXPECTED_DEPLOY_KEY_ID,
          title: 'writer',
          enabled: true,
          read_only: false,
          key: SAMPLE_KEY,
        },
      ],
      { expectedTitleHash, expectedFingerprint: SAMPLE_FP }
    ),
    []
  );

  // Extra deploy key fails closed (GitHub applies DeployKey bypass to ALL repo deploy keys).
  const extra = auditDeployKeys(
    [
      {
        id: EXPECTED_DEPLOY_KEY_ID,
        title: 'writer',
        enabled: true,
        read_only: false,
        key: SAMPLE_KEY,
      },
      {
        id: 173431124,
        title: 'rogue-key',
        key: `ssh-ed25519 ${Buffer.from('rogue-blob').toString('base64')} rogue`,
      },
    ],
    { expectedTitleHash, expectedFingerprint: SAMPLE_FP }
  );
  assert.ok(extra.some((f) => f.code === 'DEPLOY_KEY_COUNT_DRIFT'));
  assert.ok(extra.some((f) => f.code === 'UNEXPECTED_DEPLOY_KEY'));

  // Zero keys or wrong fingerprint fails closed.
  const empty = auditDeployKeys([], {
    expectedTitleHash,
    expectedFingerprint: SAMPLE_FP,
  });
  assert.ok(empty.some((f) => f.code === 'DEPLOY_KEY_COUNT_DRIFT'));

  const wrongFp = auditDeployKeys(
    [
      {
        id: EXPECTED_DEPLOY_KEY_ID,
        title: 'writer',
        enabled: true,
        read_only: false,
        key: SAMPLE_KEY,
      },
    ],
    { expectedFingerprint: 'SHA256:different' }
  );
  assert.ok(wrongFp.some((f) => f.code === 'UNEXPECTED_DEPLOY_KEY'));
});

test('auditRulesets enforces zero bypass on 29675810 and only the tag creation and landing key exceptions', () => {
  const healthy = [
    {
      id: IMMUTABLE_RULESET_ID,
      name: 'Release tags immutable',
      target: 'tag',
      enforcement: 'active',
      conditions: {
        ref_name: { include: ['refs/tags/release/**'], exclude: [] },
      },
      rules: [
        { type: 'update' },
        { type: 'deletion' },
        { type: 'non_fast_forward' },
      ],
      bypass_actors: [],
    },
    {
      id: CREATION_RULESET_ID,
      name: 'Release tag creation',
      target: 'tag',
      enforcement: 'active',
      conditions: {
        ref_name: { include: ['refs/tags/release/**'], exclude: [] },
      },
      rules: [{ type: 'creation' }],
      bypass_actors: [
        { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' },
        { actor_type: 'DeployKey', actor_id: null, bypass_mode: 'always' },
      ],
    },
    {
      id: MAIN_UPDATE_RULESET_ID,
      target: 'branch',
      enforcement: 'disabled',
      conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
      rules: [{ type: 'update' }],
      bypass_actors: [
        { actor_type: 'User', actor_id: 81307469, bypass_mode: 'always' },
      ],
    },
    {
      id: 100,
      name: 'Protect main',
      target: 'branch',
      enforcement: 'active',
      bypass_actors: [
        { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' },
      ],
    },
  ];
  const scope = {
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
  };
  healthy.push(
    {
      ...scope,
      id: 30776337,
      rules: [
        {
          type: 'required_status_checks',
          parameters: {
            do_not_enforce_on_create: true,
            strict_required_status_checks_policy: false,
            required_status_checks: [
              { context: 'Queue verdict: Test', integration_id: 15368 },
              { context: 'Queue verdict: Types', integration_id: 15368 },
            ],
          },
        },
      ],
    },
    {
      ...scope,
      id: 29296243,
      rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
    }
  );
  const landingKey = [
    { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'always' },
  ];
  healthy.push(
    {
      ...scope,
      id: MAIN_QUEUE_RULESET_ID,
      bypass_actors: landingKey,
      rules: [
        {
          type: 'merge_queue',
          parameters: {
            check_response_timeout_minutes: 120,
            grouping_strategy: 'ALLGREEN',
            max_entries_to_build: 3,
            max_entries_to_merge: 1,
            merge_method: 'SQUASH',
            min_entries_to_merge: 1,
            min_entries_to_merge_wait_minutes: 2,
          },
        },
        healthy.find((r) => r.id === 30776337).rules[0],
      ],
    },
    {
      ...scope,
      id: MAIN_PULL_REQUEST_RULESET_ID,
      bypass_actors: landingKey,
      rules: [
        {
          type: 'pull_request',
          parameters: {
            allowed_merge_methods: ['squash'],
            dismiss_stale_reviews_on_push: false,
            dismissal_restriction: { allowed_actors: [], enabled: false },
            require_code_owner_review: false,
            require_extra_approval_for_unattributed_changes: true,
            require_last_push_approval: false,
            required_approving_review_count: 0,
            required_review_thread_resolution: false,
            required_reviewers: [],
          },
        },
      ],
    }
  );
  assert.deepEqual(auditRulesets(healthy), []);
  for (const id of [MAIN_QUEUE_RULESET_ID, MAIN_PULL_REQUEST_RULESET_ID]) {
    for (const bypass_actors of [
      [],
      [{ ...landingKey[0], bypass_mode: 'exempt' }],
      [{ ...landingKey[0], actor_id: 174847103 }],
      [
        ...landingKey,
        { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' },
      ],
    ]) {
      assert(
        auditRulesets(
          healthy.map((r) => (r.id === id ? { ...r, bypass_actors } : r))
        ).some(
          (f) => f.rulesetId === id && f.code === 'MAIN_PROTECTION_DRIFT'
        )
      );
    }
  }
  for (const id of [
    30776337,
    29296243,
    MAIN_QUEUE_RULESET_ID,
    MAIN_PULL_REQUEST_RULESET_ID,
  ]) {
    const without = healthy.filter((r) => r.id !== id);
    const rule = healthy.find((r) => r.id === id);
    for (const change of [
      null,
      { enforcement: 'disabled' },
      { rules: [] },
      { bypass_actors: [{ actor_type: 'User' }] },
      { conditions: {} },
    ]) {
      const rows = change ? [...without, { ...rule, ...change }] : without;
      assert(
        auditRulesets(rows).some(
          (f) => f.rulesetId === id && f.code === 'MAIN_PROTECTION_DRIFT'
        )
      );
    }
  }
  const creation = healthy[1];
  for (const change of [
    { target: 'other' },
    { enforcement: 'disabled' },
    {
      conditions: {
        ref_name: {
          ...creation.conditions.ref_name,
          exclude: ['~DEFAULT_BRANCH'],
        },
      },
    },
    {
      bypass_actors: creation.bypass_actors.map((a) => ({
        ...a,
        bypass_mode: 'exempt',
      })),
    },
  ]) {
    assert(
      auditRulesets(
        healthy.map((r) => (r === creation ? { ...r, ...change } : r))
      ).some((f) => f.rulesetId === creation.id)
    );
  }
  // The unused update rule may be off or gone, never on.
  for (const enforcement of ['active', 'evaluate', undefined]) {
    assert(
      auditRulesets(
        healthy.map((r, j) => (j === 2 ? { ...r, enforcement } : r))
      ).some((f) => f.code === 'MAIN_UPDATE_RULESET_DRIFT')
    );
  }
  assert.deepEqual(
    auditRulesets(healthy.filter((r) => r.id !== MAIN_UPDATE_RULESET_ID)),
    []
  );

  // Emptied conditions or missing rules fail closed.
  const scopeDrift = auditRulesets([
    { ...healthy[0], conditions: { ref_name: { include: [] } } },
    {
      ...healthy[1],
      rules: [],
      bypass_actors: [
        { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' },
      ],
    },
    healthy[2],
  ]);
  assert.ok(scopeDrift.some((f) => f.code === 'IMMUTABLE_RULESET_SCOPE_DRIFT'));
  assert.ok(scopeDrift.some((f) => f.code === 'CREATION_RULESET_RULE_MISSING'));
  assert.ok(
    scopeDrift.some(
      (f) => f.code === 'CREATION_RULESET_DEPLOY_KEY_BYPASS_MISSING'
    )
  );

  // Any bypass on 29675810 fails closed.
  const immDrift = auditRulesets([
    {
      ...healthy[0],
      bypass_actors: [
        { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' },
      ],
    },
    healthy[1],
    healthy[2],
  ]);
  assert.ok(immDrift.some((f) => f.code === 'IMMUTABLE_RULESET_BYPASS_DRIFT'));

  // DeployKey bypass on any other ruleset (e.g. main branch or wave1-baseline) fails closed.
  const branchBypass = auditRulesets([
    healthy[0],
    healthy[1],
    {
      ...healthy[3],
      bypass_actors: [
        { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' },
        { actor_type: 'DeployKey', actor_id: null, bypass_mode: 'always' },
      ],
    },
  ]);
  assert.ok(
    branchBypass.some((f) => f.code === 'UNEXPECTED_DEPLOY_KEY_BYPASS')
  );
});

test('auditReleaseTags detects off-main, prefix-mismatched, malformed, and unclaimed release tags', async () => {
  const fetcher = async (url) => {
    if (url.includes(`/compare/${S1}...${S2}`)) {
      return Response.json({
        status: 'ahead',
        ahead_by: 1,
        behind_by: 0,
        total_commits: 1,
        base_commit: { sha: S1 },
        merge_base_commit: { sha: S1 },
      });
    }
    if (url.includes(`/compare/${OFF}...${S2}`)) {
      return Response.json({
        status: 'diverged',
        ahead_by: 1,
        behind_by: 1,
        total_commits: 1,
        base_commit: { sha: OFF },
        merge_base_commit: { sha: S1 },
      });
    }
    return new Response('', { status: 404 });
  };

  const valid = await auditReleaseTags({
    fetcher,
    token: 'synthetic',
    mainSha: S2,
    tagRefs: [
      {
        ref: `refs/tags/release/tasks/${S1.slice(0, 12)}`,
        object: { type: 'commit', sha: S1 },
      },
    ],
    knownClaims: new Set([`tasks\0${S1}`]),
  });
  assert.deepEqual(valid, []);

  const rogue = await auditReleaseTags({
    fetcher,
    token: 'synthetic',
    mainSha: S2,
    tagRefs: [
      {
        ref: `refs/tags/release/tasks/${OFF.slice(0, 12)}`,
        object: { type: 'commit', sha: OFF },
      },
      {
        ref: `refs/tags/release/tasks/${S2.slice(0, 12)}`,
        object: { type: 'commit', sha: S1 },
      },
      {
        ref: 'refs/tags/release/bad-no-sha',
        object: { type: 'commit', sha: S1 },
      },
      {
        ref: `refs/tags/release/mastermind/${S1.slice(0, 12)}`,
        object: { type: 'commit', sha: S1 },
      },
    ],
    knownClaims: new Set([`tasks\0${S1}`]),
  });
  const codes = rogue.map((f) => f.code);
  assert.ok(codes.includes('ROGUE_OFF_MAIN_RELEASE_TAG'));
  assert.ok(codes.includes('TAG_SHA_PREFIX_MISMATCH'));
  assert.ok(codes.includes('MALFORMED_RELEASE_TAG'));
  assert.ok(codes.includes('UNCLAIMED_RELEASE_TAG'));
});

test('B3 CI guard: release-tagger environment and RELEASE_TAGGER_* secrets stay isolated to main-follow-driver tag-and-dispatch', () => {
  const wfDir = join(process.cwd(), '.github/workflows');
  const files = readdirSync(wfDir).filter((f) => /\.ya?ml$/u.test(f));
  let matchedTaggerJobs = 0;

  for (const file of files) {
    const raw = readFileSync(join(wfDir, file), 'utf8');
    if (file !== 'main-follow-driver.yaml') {
      assert.doesNotMatch(
        raw,
        /RELEASE_TAGGER_[A-Z0-9_]+/u,
        `${file} must never reference any RELEASE_TAGGER_* credential`
      );
    }
    const wf = readWorkflow(file);
    for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
      const envName =
        typeof job?.environment === 'string'
          ? job.environment
          : job?.environment?.name;
      if (envName === 'release-tagger') {
        assert.equal(
          file,
          'main-follow-driver.yaml',
          `${file}:${jobId} must not target environment release-tagger`
        );
        assert.equal(
          jobId,
          'tag-and-dispatch',
          `only tag-and-dispatch may target release-tagger (found ${jobId})`
        );
        matchedTaggerJobs += 1;
      }
    }
  }
  assert.equal(
    matchedTaggerJobs,
    1,
    'main-follow-driver.yaml:tag-and-dispatch must target environment release-tagger'
  );
});

test('oxc-check.yaml and pr-checks.yaml do not grant contents: write', () => {
  const oxc = readWorkflow('oxc-check.yaml');
  for (const [jobId, job] of Object.entries(oxc.jobs ?? {})) {
    assert.notEqual(
      job?.permissions?.contents,
      'write',
      `oxc-check.yaml:${jobId} must not grant contents: write`
    );
  }
  const prChecks = readWorkflow('pr-checks.yaml');
  assert.notEqual(
    prChecks.jobs?.oxc?.permissions?.contents,
    'write',
    'pr-checks.yaml:oxc must not grant contents: write'
  );
});
