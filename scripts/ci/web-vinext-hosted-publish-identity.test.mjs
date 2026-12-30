import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  startPins,
  assertClaim,
  finishPin,
  receiptHash,
} from './web-vinext-release-pin.mjs';
import { toolingDigest, assertTooling } from './web-vinext-tooling.mjs';

const source = 'a'.repeat(40),
  dispatch = 'b'.repeat(40),
  live = 'c'.repeat(40);
test('tooling binds the workflow tree and rejects missing or changed inputs', () => {
  const digest = toolingDigest(dispatch, (_cmd, args) => {
    assert.ok(args.includes(dispatch) && args.includes('scripts/ci'));
    return Buffer.from('tree');
  });
  assertTooling({ toolingSha256: digest }, dispatch, () => digest);
  assert.throws(() => assertTooling({}, dispatch, () => digest));
  assert.throws(() =>
    assertTooling({ toolingSha256: digest }, dispatch, () =>
      toolingDigest(dispatch, () => Buffer.from('other'))
    )
  );
  assert.throws(() => toolingDigest(dispatch, () => Buffer.alloc(0)));
});
test('release binds verified receipt bytes, distinct live revisions and canonical readback', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vinext-pin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'sealed'));
  const path = join(dir, 'sealed', 'receipt.json');
  writeFileSync(path, '{}');
  const env = {
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    VINEXT_WORKFLOW_SHA: dispatch,
  };
  const plan = {
    sha: source,
    receiptHash: receiptHash(dir),
    build: { workflowSha: dispatch, toolingSha256: '7'.repeat(64) },
  };
  const writes = [live, live, 'd'.repeat(40)].map((sha) => ({
    before: { sha, deployment: { id: 'deploy' }, version: { id: 'old' } },
    target: { family: 'api-core' },
    candidate: { id: 'next' },
  }));
  let calls = 0;
  let active = 'old';
  const provider = {
    active: async () => ({
      id: 'deploy',
      versions: [{ version_id: active, percentage: 100 }],
    }),
  };
  const pins = await startPins(
    plan,
    dir,
    env,
    writes,
    provider,
    async (input) => {
      assert.deepEqual(await input.readCurrent(), {
        claim: input.claim,
        live: input.live,
      });
      calls++;
      assert.equal(input.artifact.toString(), '{}');
      assert.equal(input.dispatch, dispatch);
      return {
        ok: true,
        app: 'web',
        source: input.source,
        liveBefore: input.live,
        claimId: input.claim.id,
        digest: input.digest,
      };
    },
    () => env.GITHUB_RUN_ID
  );
  assert.equal(calls, 2);
  const finish = (values) =>
    finishPin(pins.get(live), values, provider, writes[0]);
  await assert.rejects(finish([source]), /PIN_RECEIPT/u);
  active = 'next';
  assert.equal((await finish([source, source])).liveAfter, source);
  for (const values of [[], [source, live], [live]])
    await assert.rejects(finish(values));
  writeFileSync(path, 'tampered');
  await assert.rejects(
    startPins(plan, dir, env, writes, provider),
    /PIN_HASH/u
  );
});

test('a proven cut-off stage passes the start check and never the final one', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vinext-pin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'sealed'));
  writeFileSync(join(dir, 'sealed', 'receipt.json'), '{}');
  const env = {
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    VINEXT_WORKFLOW_SHA: dispatch,
  };
  const plan = { sha: source, build: {} };
  const state = {
    before: { sha: live, deployment: { id: 'stage' }, version: { id: 'old' } },
    target: { family: 'api-core' },
    candidate: { id: 'next' },
  };
  const start = (id, shares) => {
    const versions = Object.entries(shares).map(([version_id, percentage]) => ({
      version_id,
      percentage,
    }));
    const provider = { active: async () => ({ id, versions }) };
    return startPins(
      plan,
      dir,
      env,
      [state],
      provider,
      ({ readCurrent }) => readCurrent(),
      () => env.GITHUB_RUN_ID
    );
  };
  assert.equal(
    (await start('stage', { old: 100, cut: 0 })).get(live).live,
    live
  );
  for (const [id, shares] of [
    ['other', { old: 100, cut: 0 }],
    ['stage', { old: 90, cut: 10 }],
    ['stage', { old: 0, cut: 100 }],
    ['stage', { old: 0 }],
  ])
    await assert.rejects(start(id, shares));
  const receipt = {
    ok: true,
    app: 'web',
    source,
    liveBefore: live,
    claimId: '123',
    digest: '7'.repeat(64),
  };
  const finish = (versions) =>
    finishPin(
      receipt,
      [source],
      { active: async () => ({ id: 'promote', versions }) },
      state
    );
  const next = { version_id: 'next', percentage: 100 };
  assert.equal((await finish([next])).liveAfter, source);
  await assert.rejects(finish([next, { version_id: 'cut', percentage: 0 }]));
});

test('only the active main workflow can retain the publication claim', () => {
  const repo = { full_name: 'tutur3u/platform' };
  const env = { GITHUB_RUN_ID: '123', VINEXT_WORKFLOW_SHA: dispatch };
  const run = {
    id: 123,
    head_sha: dispatch,
    repository: repo,
    head_repository: repo,
    head_branch: 'main',
    event: 'workflow_dispatch',
    path: '.github/workflows/web-vinext-families-publish.yaml',
    run_attempt: 1,
    status: 'in_progress',
  };
  assert.equal(
    assertClaim(env, () => run),
    '123'
  );
  for (const delta of [
    { id: 124 },
    { head_sha: source },
    { status: 'completed' },
    { run_attempt: 2 },
    { path: 'other' },
    { event: 'push' },
    { head_repository: null },
  ])
    assert.throws(() => assertClaim(env, () => ({ ...run, ...delta })));
});
