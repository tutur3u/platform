// GH-446 rollback floor guard for the Tasks publisher (Desk e E195(3),
// GH-1655): units for the decision, then the real CLI's rollback path run in
// a child process against a faked fetch, and a mutant without the guard call.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  ROLLBACK_SIGNER_SECRET,
  ROLLBACK_SOURCE_FLOOR,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import {
  guardTasksRollback,
  isOwnTasksPreview,
} from './tasks-rollback-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = 'a'.repeat(40);
const PREVIOUS_SHA = 'b'.repeat(40);
const PREVIOUS = '11111111-1111-4111-8111-111111111111';
const CANDIDATE = '22222222-2222-4222-8222-222222222222';
const OPERATION = 'tasks:33333333-3333-4333-8333-333333333333';
const SIGNED = {
  resources: {
    bindings: [{ type: 'secret_text', name: ROLLBACK_SIGNER_SECRET }],
  },
};
const UNSIGNED = { resources: { bindings: [] } };
const receipt = {
  sourceSha: SOURCE,
  operation: OPERATION,
  previousVersion: PREVIOUS,
  previousSha: PREVIOUS_SHA,
  candidateVersion: CANDIDATE,
};
const activated = {
  id: '44444444-4444-4444-8444-444444444444',
  annotations: { 'workers/message': `${OPERATION}:activate` },
  versions: [{ version_id: CANDIDATE, percentage: 100 }],
};
const preview = {
  ...activated,
  annotations: { 'workers/message': `${OPERATION}:preview` },
  versions: [
    { version_id: PREVIOUS, percentage: 100 },
    { version_id: CANDIDATE, percentage: 0 },
  ],
};
const restored = {
  id: '55555555-5555-4555-8555-555555555555',
  annotations: { 'workers/message': `${OPERATION}:rollback` },
  versions: [{ version_id: PREVIOUS, percentage: 100 }],
};
const completed = {
  rollbackDeployment: restored.id,
  rollbackFromDeployment: preview.id,
  rollbackBy: 'publish',
  rollbackVerified: true,
};
const foreign = {
  ...restored,
  id: '66666666-6666-4666-8666-666666666666',
  annotations: { 'workers/message': 'another release' },
};
const env = { GITHUB_REPOSITORY: 'tutur3u/platform', GH_TOKEN: 'gh-fixture' };

function decide({
  active = activated,
  status = 'ahead',
  detail = SIGNED,
  receiptPatch = {},
  compare,
  readFails = false,
} = {}) {
  const reads = { compare: [], version: [] };
  return {
    reads,
    run: () =>
      guardTasksRollback({
        active,
        receipt: { ...receipt, ...receiptPatch },
        env,
        fetcher: async (url) => {
          reads.compare.push(url);
          if (compare) return compare(url);
          return Response.json(comparisonFor(url, status));
        },
        readVersion: async (id) => {
          reads.version.push(id);
          if (readFails) throw new Error('version read failed');
          return detail;
        },
      }),
  };
}

test('only an exact own 0% preview counts as an unstage', () => {
  assert.equal(isOwnTasksPreview(preview, receipt), true);
  assert.equal(isOwnTasksPreview(activated, receipt), false);
  assert.equal(
    isOwnTasksPreview(
      {
        versions: [
          { version_id: PREVIOUS, percentage: 90 },
          { version_id: CANDIDATE, percentage: 10 },
        ],
      },
      receipt
    ),
    false
  );
});

test('restoring over the own preview never asks the guard', async () => {
  const d = decide({ active: preview, status: 'behind', detail: UNSIGNED });
  await d.run();
  assert.deepEqual(d.reads, { compare: [], version: [] });
});

test('an activated candidate over a signed pre-image at or after the floor may roll back', async () => {
  const d = decide();
  await d.run();
  assert.ok(
    d.reads.compare[0].includes(
      `/compare/${ROLLBACK_SOURCE_FLOOR}...${PREVIOUS_SHA}`
    )
  );
  assert.deepEqual(d.reads.version, [PREVIOUS]);
});

for (const [name, setup, pattern] of [
  ['a pre-image behind the floor', { status: 'behind' }, /or a descendant/],
  ['a pre-image diverged from the floor', { status: 'diverged' }, /./],
  ['a pre-image without the signer', { detail: UNSIGNED }, /does not bind/],
  ['an unreadable pre-image version', { readFails: true }, /./],
  [
    'a failed compare request',
    {
      compare: () => {
        throw new TypeError('network down');
      },
    },
    /./,
  ],
  [
    'a compare error response',
    { compare: () => Response.json({ message: 'Not Found' }, { status: 404 }) },
    /./,
  ],
  [
    'a receipt without the previous SHA',
    { receiptPatch: { previousSha: undefined } },
    /./,
  ],
  ['a malformed previous SHA', { receiptPatch: { previousSha: 'main' } }, /./],
  [
    'a receipt without the previous version',
    { receiptPatch: { previousVersion: undefined } },
    /./,
  ],
])
  test(`the Tasks guard refuses ${name}`, async () => {
    const d = decide(setup);
    await assert.rejects(d.run(), (error) => {
      assert.ok(error instanceof RollbackRefusedError);
      assert.match(error.message, pattern);
      return true;
    });
  });

test('the Tasks guard reads no version for a pre-image it cannot place', async () => {
  for (const setup of [
    { status: 'behind' },
    { receiptPatch: { previousSha: undefined } },
  ]) {
    const d = decide(setup);
    await assert.rejects(d.run(), RollbackRefusedError);
    assert.deepEqual(d.reads.version, []);
  }
});

// The real CLI, in a child process, with fetch replaced by a fake.
const PRELOAD = `
import { appendFileSync, readFileSync } from 'node:fs';
const { comparisonFor } = await import(process.env.TASKS_FAKE_COMPARE);
const s = JSON.parse(readFileSync(process.env.TASKS_FAKE, 'utf8'));
let reads = 0;
let posted = false;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = init.method ?? 'GET';
  appendFileSync(process.env.TASKS_FAKE_LOG, JSON.stringify({ url, method }) + '\\n');
  const json = (body, status = 200) => Response.json(body, { status });
  if (url.startsWith('https://tasks.tuturuuu.com/api/build-info'))
    return new Response(JSON.stringify({ appName: 'tasks', commitHash: s.previousSha }), {
      status: 200, headers: { 'x-tuturuuu-runtime': 'native' } });
  if (url.startsWith('https://api.github.com/'))
    return json(comparisonFor(url, s.compareStatus));
  if (url.endsWith('/deployments') && method === 'GET') {
    const history = s.histories[Math.min(reads++, s.histories.length - 1)];
    if (history === null) return new Response('unreadable', { status: 502 });
    const deployments = posted ? [s.restored, ...history] : history;
    return json({ success: true, result: { deployments } });
  }
  if (url.endsWith('/deployments') && method === 'POST') {
    posted = true;
    return json({ success: true, result: { id: s.restored.id } });
  }
  if (url.includes('/versions/')) return json({ success: true, result: s.version });
  return json({ success: false, errors: [{ code: 404 }] }, 404);
};
`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-rollback-guard-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));
fs.writeFileSync(path.join(work, 'preload.mjs'), PRELOAD);
let runs = 0;

function cli(
  script,
  {
    active = activated,
    status = 'ahead',
    version = SIGNED,
    histories = [[active]],
    receiptPatch = {},
  } = {}
) {
  const dir = path.join(work, `run${(runs += 1)}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(
    path.join(dir, 'receipt.json'),
    JSON.stringify({ ...receipt, ...receiptPatch })
  );
  fs.writeFileSync(
    path.join(dir, 'fake.json'),
    JSON.stringify({
      histories,
      restored,
      compareStatus: status,
      version,
      previousSha: PREVIOUS_SHA,
    })
  );
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(log, '');
  let code = 0;
  let stderr = '';
  try {
    execFileSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(path.join(work, 'preload.mjs')).href,
        script,
        'rollback',
      ],
      {
        cwd: path.resolve(HERE, '../..'),
        env: {
          PATH: process.env.PATH,
          TASKS_SOURCE_SHA: SOURCE,
          CLOUDFLARE_ACCOUNT_ID: 'e'.repeat(32),
          CLOUDFLARE_API_TOKEN: 'cf-fixture',
          TASKS_PUBLICATION_DIR: dir,
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GH_TOKEN: 'gh-fixture',
          TASKS_FAKE: path.join(dir, 'fake.json'),
          TASKS_FAKE_LOG: log,
          TASKS_FAKE_COMPARE: pathToFileURL(
            path.join(HERE, 'github-compare-test-fixtures.mjs')
          ).href,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
      }
    );
  } catch (error) {
    code = error.status;
    stderr = String(error.stderr);
  }
  const calls = fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const saved = JSON.parse(
    fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8')
  );
  return {
    code,
    stderr,
    saved,
    reads: calls.filter(
      ({ method, url }) => method === 'GET' && url.endsWith('/deployments')
    ).length,
    writes: calls.filter(({ method }) => method === 'POST'),
  };
}

const REAL = path.join(HERE, 'tasks-native-publish.mjs');

test('the Tasks CLI refuses to roll an activated candidate back to an unsigned pre-image', () => {
  const r = cli(REAL, { version: UNSIGNED });
  assert.equal(r.code, 1);
  assert.deepEqual(r.writes, []);
  assert.match(r.saved.rollbackRefused, /does not bind/);
  assert.match(r.stderr, /Nothing was rolled back/);
});

test('the Tasks CLI refuses a pre-image behind the floor', () => {
  const r = cli(REAL, { status: 'behind' });
  assert.equal(r.code, 1);
  assert.deepEqual(r.writes, []);
  assert.match(r.saved.rollbackRefused, /or a descendant/);
});

test('the Tasks CLI rolls back to a signed pre-image at or after the floor', () => {
  const r = cli(REAL);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.writes.length, 1);
  assert.equal(r.saved.rollbackRefused, undefined);
  assert.equal(r.saved.rollbackDeployment, restored.id);
  assert.equal(r.saved.rollbackFromDeployment, activated.id);
  assert.equal(r.saved.rollbackBy, 'reconcile');
  assert.equal(r.saved.rollbackVerified, true);
});

test('the Tasks CLI unstages its own preview without asking the guard', () => {
  const r = cli(REAL, { active: preview, status: 'behind', version: UNSIGNED });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.writes.length, 1);
});

test('Tasks reconciliation waits out a stale read of the preview after an inline restore', () => {
  const r = cli(REAL, {
    histories: [[preview], [restored, preview]],
    receiptPatch: completed,
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.writes, []);
  assert.equal(r.saved.rollbackBy, 'publish');
});

test('Tasks reconciliation verifies a recorded restore interrupted before public identity proof', () => {
  const r = cli(REAL, {
    histories: [[restored, preview]],
    receiptPatch: { ...completed, rollbackVerified: undefined },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.writes, []);
  assert.equal(r.saved.rollbackVerified, true);
  assert.equal(r.saved.rollbackBy, 'publish');
});

for (const [name, history, pattern] of [
  [
    'a newer deployment of the same version',
    [foreign, restored, preview],
    /restore deployment changed/,
  ],
  [
    'an intervening deployment',
    [restored, foreign, preview],
    /restore predecessor changed/,
  ],
  [
    'a partial restore',
    [{ ...restored, versions: preview.versions }, preview],
    /does not serve only/,
  ],
  [
    'the wrong version at 100%',
    [{ ...restored, versions: activated.versions }, preview],
    /does not serve only/,
  ],
  [
    'the previous version below 100%',
    [
      { ...restored, versions: [{ version_id: PREVIOUS, percentage: 99 }] },
      preview,
    ],
    /does not serve only/,
  ],
  [
    'a foreign annotation',
    [{ ...restored, annotations: foreign.annotations }, preview],
    /restore annotation changed/,
  ],
  ['an unreadable deployment list', null, /JSON/],
  ['missing history', [restored], /restore predecessor changed/],
]) {
  test(`Tasks reconciliation rejects ${name}`, () => {
    const r = cli(REAL, { histories: [history], receiptPatch: completed });
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, pattern);
    assert.deepEqual(r.writes, []);
  });
}

test('Tasks reconciliation bounds repeated stale deployment reads', () => {
  const r = cli(REAL, { histories: [[preview]], receiptPatch: completed });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /restore deployment changed/);
  assert.equal(r.reads, 3);
  assert.deepEqual(r.writes, []);
});

test('Tasks reconciliation requires the restoring step in the receipt', () => {
  const r = cli(REAL, {
    histories: [[restored, preview]],
    receiptPatch: { ...completed, rollbackBy: undefined },
  });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /restore step is missing/);
  assert.deepEqual(r.writes, []);
});

test('Tasks rollback leaves the original deployment alone before staging', () => {
  const r = cli(REAL, {
    histories: [[foreign]],
    receiptPatch: { previousDeployment: foreign.id },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.writes, []);
});

test('Tasks rollback rejects an unrecorded deployment of the previous version', () => {
  const r = cli(REAL, { histories: [[foreign, preview]] });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /another owner/);
  assert.deepEqual(r.writes, []);
});

test('mutant Tasks CLI without the guard call rolls back to an unsigned pre-image', () => {
  const source = fs.readFileSync(REAL, 'utf8');
  const from = '    await guardTasksRollback({';
  assert.equal(source.split(from).length, 2, 'mutation site must be unique');
  const mutated = source
    .replace(from, '    if (false) await guardTasksRollback({')
    .replace(
      /from '\.\/([^']+)'/gu,
      (_m, sibling) => `from '${pathToFileURL(path.join(HERE, sibling)).href}'`
    )
    .replace(
      /from '\.\.\/([^']+)'/gu,
      (_m, sibling) =>
        `from '${pathToFileURL(path.join(HERE, '..', sibling)).href}'`
    );
  const copy = path.join(work, 'mutant-tasks-native-publish.mjs');
  fs.writeFileSync(copy, mutated);
  const r = cli(copy, { version: UNSIGNED });
  assert.equal(r.writes.length, 1, r.stderr);
});
