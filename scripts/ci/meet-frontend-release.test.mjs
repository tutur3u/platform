import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import test from 'node:test';
import {
  CF_SCRIPT_CONFLICT_MODULE,
  reviewedScriptApiOverride,
} from './meet-frontend-release-override.mjs';
import {
  approvedOverride,
  canonicalApproval,
} from './meet-frontend-release-approval.mjs';
import {
  preflightMeetFrontend,
  publishMeetFrontend,
  verifyLiveApproval,
  verifyPreparedApproval,
  verifyServingVersion,
} from './meet-frontend-release.mjs';
import { wave1CfPackagePath } from './wave1-cf-output.mjs';

const CURRENT = '11111111-1111-4111-8111-111111111111';
const MOVED = '22222222-2222-4222-8222-222222222222';
const UPLOADED = '33333333-3333-4333-8333-333333333333';
const DEPRECATED = ['MEET_AI', 'ENABLED_WORKSPACE_IDS'].join('_');
const plain = (name, text = 'synthetic') => ({
  name,
  type: 'plain_text',
  text,
});
const secret = {
  name: 'TOKEN',
  type: 'secret_text',
  text: 'synthetic-secret-value',
};

function release(
  t,
  { live, next = [secret], proposed = {}, move = false } = {}
) {
  const build = mkdtempSync(join(tmpdir(), 'meet-frontend-release-'));
  t.after(() => rmSync(build, { recursive: true, force: true }));
  const worker = 'tuturuuu-meet';
  const configDir = join(build, '.cloudflare/output/v1/workers/default');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    join(configDir, 'worker.config.json'),
    JSON.stringify({ name: worker, env: proposed })
  );
  writeFileSync(join(build, '.cloudflare/output/v1/config.json'), '{}');
  writeFileSync(
    join(build, 'void-cf-receipt.json'),
    JSON.stringify({ worker, treeSha256: buildOutputTreeDigest(build) })
  );
  let listReads = 0;
  const writes = [];
  const logs = [];
  return {
    writes,
    logs,
    run(expectedVersion, env = {}) {
      return publishMeetFrontend(
        { build, message: 'source', expectedVersion },
        {
          // The upload is credentialed, so the account preflight needs one.
          env: { CLOUDFLARE_ACCOUNT_ID: 'e'.repeat(32), ...env },
          sleep: () => {},
          log: (line) => logs.push(line),
          run: (_command, args) => {
            const cli = args.slice(args.indexOf('workers'));
            if (cli[1] === 'deployments' && cli[2] === 'list') {
              const version = ++listReads > 3 && move ? MOVED : CURRENT;
              return JSON.stringify({
                deployments: [
                  { versions: [{ version_id: version, percentage: 100 }] },
                ],
              });
            }
            if (cli[1] === 'versions' && cli[2] === 'list')
              return JSON.stringify([{ id: UPLOADED }]);
            if (cli[1] === 'versions' && cli[2] === 'get') {
              return JSON.stringify({
                bindings: cli[3] === UPLOADED ? next : live,
              });
            }
            assert.deepEqual(cli.slice(0, 3), [
              'workers',
              'versions',
              'create',
            ]);
            writes.push(args);
            return `Worker Version ID: ${UPLOADED}`;
          },
        }
      );
    },
  };
}

test('blocks an unapproved omission before upload', (t) => {
  const lane = release(t, {
    live: [plain('EXTRA', 'private-plain-value'), secret],
  });
  assert.throws(
    () => lane.run(undefined, { CF_BIN: '/fixture/cf' }),
    (error) => {
      assert.match(error.message, /drop unapproved plain variables: EXTRA/u);
      assert.doesNotMatch(
        error.message,
        /private-plain-value|synthetic-secret-value/u
      );
      return true;
    }
  );
  assert.deepEqual(lane.writes, []);
});

test('blocks a non-var from replacing a live JSON variable', (t) => {
  const lane = release(t, {
    live: [{ name: 'PREFERENCES', type: 'json', json: { fixture: true } }],
    proposed: { PREFERENCES: { type: 'worker', worker: 'fixture' } },
  });
  assert.throws(
    () => lane.run(undefined, { CF_BIN: '/fixture/cf' }),
    /PREFERENCES/u
  );
  assert.deepEqual(lane.writes, []);
});

test('allows reviewed removal and uses unmodified cf', (t) => {
  const lane = release(t, {
    live: [plain(DEPRECATED), plain('FLAG', 'off'), secret],
    next: [plain('FLAG', 'on'), secret],
    proposed: { FLAG: { type: 'text', value: 'on' } },
  });
  assert.equal(
    lane.run(undefined, { CF_BIN: '/fixture/cf' }).versionId,
    UPLOADED
  );
  assert.deepEqual(lane.writes[0].slice(0, 3), [
    'workers',
    'versions',
    'create',
  ]);
  assert.equal(lane.logs.length, 1);
  assert.match(lane.logs[0], new RegExp(`${DEPRECATED}.*b9e9e9479d`, 'u'));
  assert.doesNotMatch(lane.logs[0], /synthetic/u);
});

test('rejects readback without an inherited serving secret', (t) => {
  const lane = release(t, { live: [secret], next: [] });
  assert.throws(
    () => lane.run(undefined, { CF_BIN: '/fixture/cf' }),
    /inherited secret missing from upload/u
  );
  assert.equal(lane.writes.length, 1);
});

test('signed approval is bound to output, source and the exact run attempt', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const expected = {
    source: 'a'.repeat(40),
    digest: 'b'.repeat(64),
    run: '123',
    attempt: '1',
  };
  const payload = Buffer.from(
    canonicalApproval({
      ...expected,
      worker: 'tuturuuu-meet',
      version: CURRENT,
      expires: 1000,
    })
  );
  const signature = sign(null, payload, privateKey).toString('base64url');
  const approval = `${payload.toString('base64url')}.${signature}`;
  const options = { key: publicKey, now: 0 };
  const prepared = {
    ...expected,
    worker: 'tuturuuu-meet',
    version: CURRENT,
    expires: 1000,
  };
  assert.equal(
    verifyPreparedApproval(approval, prepared, prepared, options),
    CURRENT
  );
  const liveOptions = { ...options, readServing: () => CURRENT };
  verifyLiveApproval(approval, prepared, expected, liveOptions);
  assert.throws(
    () =>
      verifyLiveApproval(approval, prepared, expected, {
        ...liveOptions,
        readServing: () => MOVED,
      }),
    /serving version changed/u
  );
  assert.throws(
    () =>
      verifyLiveApproval(approval, prepared, expected, {
        ...liveOptions,
        now: prepared.expires,
      }),
    /validity window/u
  );
  assert.throws(
    () => verifyPreparedApproval('', prepared, prepared, options),
    /Missing Meet release approval/u
  );
  assert.throws(
    () =>
      verifyPreparedApproval(
        approval,
        prepared,
        { ...prepared, digest: 'd'.repeat(64) },
        options
      ),
    /preflight tuple changed/u
  );
  assert.throws(
    () => approvedOverride(approval, expected, { ...options, now: -1_800_000 }),
    /validity window/u
  );
  assert.equal(approvedOverride(approval, expected, options), CURRENT);
  for (const change of [
    { source: 'c'.repeat(40) },
    { digest: 'd'.repeat(64) },
    { run: '124' },
    { attempt: '2' },
  ]) {
    assert.throws(
      () => approvedOverride(approval, { ...expected, ...change }, options),
      /does not match/u
    );
  }
  assert.throws(
    () => approvedOverride(approval, expected, { ...options, now: 1000 }),
    /validity window/u
  );
  const noncanonical = Buffer.concat([payload, Buffer.from(' ')]);
  const noncanonicalSignature = sign(null, noncanonical, privateKey);
  assert.throws(
    () =>
      approvedOverride(
        `${noncanonical.toString('base64url')}.${noncanonicalSignature.toString('base64url')}`,
        expected,
        options
      ),
    /canonical JSON/u
  );
  assert.throws(
    () => approvedOverride(approval + 'E', expected, options),
    /signature/u
  );
});

test('containment retains the live paid-tier text variable as false', (t) => {
  const name = 'MEET_PAID_TIER_HOSTING_ENABLED';
  const lane = release(t, {
    live: [plain(name, 'true')],
    next: [plain(name, 'false')],
    proposed: { [name]: { type: 'text', value: 'false' } },
  });
  assert.equal(
    lane.run(undefined, { CF_BIN: '/fixture/cf' }).versionId,
    UPLOADED
  );
});

test('rejects a wrong preimage and drift before creation', (t) => {
  const different = release(t, { live: [secret] });
  assert.throws(
    () => different.run(MOVED),
    /differs from the reviewed version/u
  );
  assert.deepEqual(different.writes, []);

  const changed = release(t, { live: [secret], move: true });
  assert.throws(() => changed.run(CURRENT), /version changed before upload/u);
  assert.deepEqual(changed.writes, []);
});

test('logs an override and preloads it only for creation', (t) => {
  const lane = release(t, { live: [secret] });
  assert.equal(lane.run(CURRENT).previousVersionId, CURRENT);
  assert.equal(lane.writes.length, 1);
  assert.equal(lane.writes[0][0], '--import');
  assert.match(lane.writes[0][1], /meet-frontend-release-override\.mjs$/u);
  assert.match(lane.logs.join('\n'), new RegExp(CURRENT, 'u'));
});

test('the pinned cf patch changes only Script API confirmation', () => {
  const modulePath = join(
    dirname(wave1CfPackagePath()),
    'dist',
    CF_SCRIPT_CONFLICT_MODULE
  );
  const original = readFileSync(modulePath, 'utf8');
  const patched = reviewedScriptApiOverride(original);
  const condition = '!(a===`tuturuuu-meet`&&e.command===`versions upload`)&&';
  assert.ok(patched.includes(condition));
  assert.equal(patched.replace(condition, ''), original);
  assert.throws(
    () => reviewedScriptApiOverride(original + '\n'),
    /requires the reviewed cf/u
  );
});

test('production frontend defaults match the Meet release runbook', () => {
  const config = readFileSync(
    new URL('../../apps/meet/void.config.ts', import.meta.url),
    'utf8'
  );
  const docs = readFileSync(
    new URL(
      '../../apps/docs/build/devops/meet-standalone-release.mdx',
      import.meta.url
    ),
    'utf8'
  );
  const section = docs
    .split('## Production frontend defaults')[1]
    .split('## ')[0];
  const rows = [...section.matchAll(/\| `([A-Z_]+)` \| `(true|false)` \|/gu)];
  assert.equal(rows.length, 6);
  assert.equal(new Set(rows.map(([, name]) => name)).size, 6);
  for (const [, name, value] of rows) {
    assert.match(config, new RegExp(`^\\s+${name}: '${value}',`, 'mu'));
  }
});

test('the allowlist contains only the retired workspace flag and its reason', () => {
  const entries = JSON.parse(
    readFileSync(new URL('./meet-frontend-release-vars.json', import.meta.url))
  );
  assert.deepEqual(
    entries.map(({ nameParts }) => nameParts.join('_')),
    [DEPRECATED]
  );
  assert.match(entries[0].reason, /b9e9e9479d.*recorded Mira terms/u);
});

test('automated preflight checks bindings, records serving version, and detects drift', (t) => {
  const build = mkdtempSync(join(tmpdir(), 'meet-preflight-'));
  t.after(() => rmSync(build, { recursive: true, force: true }));
  const configDir = join(build, '.cloudflare/output/v1/workers/default');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    join(configDir, 'worker.config.json'),
    JSON.stringify({
      name: 'tuturuuu-meet',
      env: { FLAG: { type: 'text', value: 'on' } },
    })
  );
  const versionFile = join(build, 'serving.txt');
  const result = preflightMeetFrontend(
    { build, source: 'a'.repeat(40), expectedVersion: CURRENT },
    {
      env: { CF_BIN: '/fixture/cf', MEET_SERVING_VERSION_FILE: versionFile },
      sleep: () => {},
      log: () => {},
      run: (_command, args) => {
        const cli = args.slice(args.indexOf('workers'));
        if (cli[1] === 'deployments' && cli[2] === 'list') {
          return JSON.stringify({
            deployments: [
              { versions: [{ version_id: CURRENT, percentage: 100 }] },
            ],
          });
        }
        return JSON.stringify({ bindings: [plain('FLAG', 'off'), secret] });
      },
    }
  );
  assert.deepEqual(result, { verified: true, version: CURRENT });
  assert.equal(readFileSync(versionFile, 'utf8').trim(), CURRENT);
  assert.equal(
    verifyServingVersion(CURRENT, { readServing: () => CURRENT }),
    CURRENT
  );
  assert.throws(
    () => verifyServingVersion(CURRENT, { readServing: () => MOVED }),
    /serving version changed/u
  );
});
