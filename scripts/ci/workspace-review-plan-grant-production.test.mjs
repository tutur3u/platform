import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SUPABASE_PROJECT_REF } from './shared-secret-targets.mjs';
import {
  runGrant,
  validate,
} from './workspace-review-plan-grant-production.mjs';

const actor = 'aaaaaaaa-0000-0000-0000-000000000001';
const workspace = 'aaaaaaaa-0000-0000-0000-000000000002';
const grant = 'aaaaaaaa-0000-0000-0000-000000000003';
const inputs = {
  actor_id: actor.toUpperCase(),
  ws_id: workspace,
  grant_id: grant,
  tier: 'PLUS',
  expires_at: '2099-01-01T12:00:00.000001Z',
  reason: '  Private reason with "quotes"\nand a newline  ',
  iris_ack_id: 'IRIS-APPROVAL-1',
  security_desk_ack_id: 'SEC-APPROVAL-1',
};
const payload = {
  p_actor_id: actor,
  p_ws_id: workspace,
  p_grant_id: grant,
  p_tier: 'PLUS',
  p_reason: inputs.reason.trim(),
  p_expires_at: inputs.expires_at,
};
const row = {
  id: grant,
  ws_id: workspace,
  created_by: actor,
  tier: 'PLUS',
  reason: payload.p_reason,
  expires_at: '2099-01-01T12:00:00.000001+00:00',
  revoked_at: null,
};

const workflow = JSON.parse(
  execFileSync(
    'bun',
    [
      '-e',
      'console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))',
      fileURLToPath(
        new URL(
          '../../.github/workflows/workspace-review-plan-grant-production.yaml',
          import.meta.url
        )
      ),
    ],
    { encoding: 'utf8' }
  )
);

test('workflow is dispatch-only, protects production and defaults to dry run', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  const config = workflow.on.workflow_dispatch.inputs;
  assert.deepEqual(
    Object.keys(config).sort(),
    [...Object.keys(inputs), 'dry_run'].sort()
  );
  for (const field of Object.keys(inputs).filter((key) => key !== 'tier')) {
    assert.equal(config[field].type, 'string');
    assert.equal(config[field].required, true);
  }
  assert.equal(config.tier.type, 'choice');
  assert.deepEqual(config.tier.options, ['PLUS', 'PRO']);
  assert.equal(config.dry_run.type, 'boolean');
  assert.equal(config.dry_run.default, true);
  assert.deepEqual(Object.keys(workflow.jobs), ['admit', 'grant']);
  const { admit, grant: job } = workflow.jobs;
  assert.equal(admit['runs-on'], 'ubuntu-latest');
  assert.deepEqual(job['runs-on'], ['self-hosted', 'tuturuuu-protected']);
  assert.equal(job.needs, 'admit');
  assert.ok(!Object.hasOwn(admit, 'environment'));
  assert.doesNotMatch(JSON.stringify(admit), /secrets\W+PRODUCTION_/u);
  assert.doesNotMatch(JSON.stringify(workflow), /refs\/heads\/production/u);
  for (const entry of [admit, job]) {
    assert.equal(
      entry.if,
      "github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref_protected && github.ref == 'refs/heads/main'"
    );
    assert.equal(
      entry.steps[0].env.TRIGGERING_ACTOR,
      '${{ github.triggering_actor }}'
    );
  }
  assert.equal(job.environment, 'supabase-production-migrations');
  assert.equal(job.concurrency['cancel-in-progress'], false);
  assert.match(job.steps[1].uses, /^actions\/checkout@[0-9a-f]{40}$/);
  assert.deepEqual(job.steps[1].with, {
    ref: '${{ github.sha }}',
    'persist-credentials': false,
  });
  assert.equal(job.steps[2].with['node-version'], 24);
  assert.equal(job.steps[3].run, 'curl --version');
  assert.deepEqual(job.steps[4].env, {
    DRY_RUN: '${{ inputs.dry_run }}',
    PRODUCTION_SUPABASE_URL: '${{ secrets.PRODUCTION_SUPABASE_URL }}',
    PRODUCTION_SUPABASE_SECRET_KEY:
      '${{ secrets.PRODUCTION_SUPABASE_SECRET_KEY }}',
  });
});

test('admission rejects foreign repositories, unprotected refs and untrusted actors', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-grant-trust-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, 'gh'),
    '#!/bin/sh\ncase "$2" in */trusted/permission) echo true ;; */unavailable/permission) exit 1 ;; *) echo false ;; esac\n',
    { mode: 0o700 }
  );
  const env = {
    PATH: `${dir}:${process.env.PATH}`,
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_ACTOR: 'trusted',
    TRIGGERING_ACTOR: 'trusted',
  };
  for (const [overrides, status] of [
    [{}, 0],
    [{ GITHUB_REF: 'refs/heads/production' }, 1],
    [{ GITHUB_REPOSITORY: 'Tutur3u/platform' }, 1],
    [{ GITHUB_EVENT_NAME: 'push' }, 1],
    [{ GITHUB_REF_PROTECTED: 'false' }, 1],
    [{ GITHUB_REF: 'refs/heads/Main' }, 1],
    [{ GITHUB_REF: 'refs/tags/main' }, 1],
    [{ GITHUB_ACTOR: 'untrusted' }, 1],
    [{ TRIGGERING_ACTOR: 'untrusted' }, 1],
    [{ TRIGGERING_ACTOR: 'unavailable' }, 1],
  ]) {
    for (const [jobName, job] of Object.entries(workflow.jobs)) {
      const result = spawnSync(
        'bash',
        ['-eo', 'pipefail', '-c', job.steps[0].run],
        { env: { ...env, ...overrides } }
      );
      assert.equal(
        result.status,
        status,
        `${jobName}: ${JSON.stringify(overrides)}`
      );
    }
  }
});

test('validation normalizes the exact RPC payload', () => {
  const now = new Date('2099-01-01T12:00:00Z');
  assert.deepEqual(validate(inputs, 'true', now), {
    payload,
    dryRun: true,
    irisAck: inputs.iris_ack_id,
    securityAck: inputs.security_desk_ack_id,
  });
  assert.equal(validate(inputs, 'false', now).dryRun, false);
});

test('invalid inputs fail closed', () => {
  const now = new Date('2099-01-01T12:00:00Z');
  for (const [field, value] of [
    ['actor_id', `${actor}\n`],
    ['ws_id', 'workspace'],
    ['grant_id', `${grant},tier.eq.PRO`],
    ['tier', 'FREE'],
    ['expires_at', '2099-02-30T12:00:00Z'],
    ['expires_at', '2099-01-02T12:00:00+00:00'],
    ['expires_at', '2099-01-01T12:00:00Z'],
    ['reason', ' \n '],
    ['reason', '💡'.repeat(501)],
    ['reason', 'contains\0nul'],
    ['iris_ack_id', ''],
    ['security_desk_ack_id', 'fake\n- injected audit line'],
  ]) {
    assert.throws(() => validate({ ...inputs, [field]: value }, 'false', now));
  }
  for (const flag of [undefined, true, 'False', '0']) {
    assert.throws(() => validate(inputs, flag, now), /Invalid dry_run/);
  }
});

test('dry run only reads grants and allows an exact idempotent match', () => {
  for (const rows of [[], [row]]) {
    let calls = 0;
    const result = runGrant(
      { payload, dryRun: true },
      (path, profile, body) => {
        calls++;
        assert.equal(profile, 'private');
        assert.equal(body, undefined);
        const url = new URL(path, 'https://fixture.invalid');
        assert.equal(url.pathname, '/workspace_review_plan_grants');
        assert.equal(
          url.searchParams.get('or'),
          `(id.eq.${grant},and(ws_id.eq.${workspace},revoked_at.is.null,expires_at.gt.now))`
        );
        assert.equal(url.searchParams.get('limit'), '2');
        return rows;
      }
    );
    assert.match(result, /^Dry run/);
    assert.equal(calls, 1);
  }
});

test('conflicts and malformed preflight responses stop before mutation', () => {
  for (const rows of [
    null,
    {},
    [row, { ...row, id: workspace }],
    [{ ...row, id: workspace }],
    [{ ...row, ws_id: actor }],
    [{ ...row, created_by: workspace }],
    [{ ...row, tier: 'PRO' }],
    [{ ...row, reason: 'different' }],
    [{ ...row, expires_at: '2099-01-01T12:00:00.000002+00:00' }],
    [{ ...row, revoked_at: row.expires_at }],
  ]) {
    const calls = [];
    assert.throws(
      () =>
        runGrant({ payload, dryRun: false }, (path) => {
          calls.push(path);
          return rows;
        }),
      /Conflicting|Unexpected grant preflight/
    );
    assert.equal(calls.length, 1);
  }
});

test('apply submits only the validated grant and checks the expected effective tier', () => {
  for (const rows of [[], [row]]) {
    const calls = [];
    const result = runGrant(
      { payload, dryRun: false },
      (path, profile, body) => {
        if (!body) return rows;
        calls.push([path, profile, body]);
        return path.endsWith('create_workspace_review_plan_grant')
          ? grant
          : 'PLUS';
      }
    );
    assert.deepEqual(calls, [
      ['/rpc/create_workspace_review_plan_grant', 'public', payload],
      ['/rpc/_resolve_workspace_tier', 'public', { p_ws_id: workspace }],
    ]);
    assert.match(result, /effective tier verified/);
  }
});

test('unconfirmed writes or tier mismatches stop without retry or success', () => {
  for (const [responses, expectedCalls] of [
    [[[], new Error('private upstream body')], 2],
    [[[], actor], 2],
    [[[], grant, 'PRO'], 3],
  ]) {
    let calls = 0;
    assert.throws(
      () =>
        runGrant({ payload, dryRun: false }, () => {
          const response = responses[calls++];
          if (response instanceof Error) throw response;
          return response;
        }),
      /Reconcile this grant ID before retrying/
    );
    assert.equal(calls, expectedCalls);
  }
});

test('curl receives credentials through a private file and cleans up after a failed response', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-grant-curl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = 'sb_secret_synthetic_fixture';
  const event = join(dir, 'event.json');
  const summary = join(dir, 'summary');
  const marker = join(dir, 'curl-called');
  writeFileSync(event, JSON.stringify({ inputs }));
  writeFileSync(
    join(dir, 'curl'),
    `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const args = process.argv.slice(2);
const config = args[args.indexOf('--config') + 1];
assert.equal(args[0], '--disable');
assert.ok(!args.join(' ').includes('${key}'));
assert.ok(!process.env.PRODUCTION_SUPABASE_SECRET_KEY);
assert.ok(args.includes('Accept-Profile: private'));
assert.equal(fs.statSync(config).mode & 0o777, 0o600);
assert.equal(fs.readFileSync(config, 'utf8'), 'header = "apikey: ${key}"\\n');
fs.writeFileSync(process.env.MARKER, 'called');
console.log('private upstream response');
process.stdout.write('302');
`,
    { mode: 0o700 }
  );
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL('./workspace-review-plan-grant-production.mjs', import.meta.url)
      ),
    ],
    {
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        TMPDIR: dir,
        MARKER: marker,
        GITHUB_EVENT_PATH: event,
        GITHUB_STEP_SUMMARY: summary,
        DRY_RUN: 'false',
        PRODUCTION_SUPABASE_URL: `https://${SUPABASE_PROJECT_REF}.supabase.co`,
        PRODUCTION_SUPABASE_SECRET_KEY: key,
      },
    }
  );
  assert.equal(readFileSync(marker, 'utf8'), 'called');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, `::add-mask::${key}\n`);
  assert.equal(result.stderr, 'Supabase request failed.\n');
  const audit = readFileSync(summary, 'utf8');
  assert.match(audit, /SEC-APPROVAL-1/);
  assert.doesNotMatch(audit, /synthetic_fixture|Private reason|Result:/);
  assert.ok(
    !readdirSync(dir).some((file) =>
      file.startsWith('workspace-review-plan-grant-')
    )
  );
});
