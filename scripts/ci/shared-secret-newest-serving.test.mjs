// A secret write deploys a copy of a Worker's newest version. The slot mint
// and `switch ... next` therefore read every target live and refuse unless its
// newest version is the only one serving, so no staged upload goes live with a
// secret. The provider log states each call and nothing that could hold a value.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { describeCall, loggedFetch } from './shared-secret-log.mjs';
import { main, switchSigner, writeWorkers } from './shared-secret.mjs';
import {
  resolveSharedSecret,
  SHARED_SECRETS,
} from './shared-secret-targets.mjs';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

const repoRoot = join(import.meta.dirname, '../..');
const SLOT = 'APP_COORDINATION_TOKEN_NEXT_SECRET';
const SIGNER = 'APP_COORDINATION_TOKEN_SIGNER';
const VALUE = 'Zk9Qd2xjTnJ0eUh2bUJxMVd6U2Y4a0xwRDNhRzVqVXhNYzJPdkVuQTdyS2g=';
const NOW = Date.parse('2030-01-01T00:00:00Z');
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const resolve = (secret) =>
  resolveSharedSecret({ secret, environment: 'production', root: repoRoot });
const plan = (secret) => ({
  ...resolve(secret),
  unrouted: [],
  webDelegated: [],
});
const names = resolve(SLOT).workers.map(({ name }) => name);
// The switch never writes the deferred satellites; on `next` it reads only
// their serving bindings.
const switched = resolve(SIGNER).workers.map(({ name }) => name);

/** How a target can differ from serving exactly its newest version. */
const STATES = {
  'a newer upload that serves nothing': [
    { newest: 2 },
    /has a newer version than the one it serves/u,
  ],
  'a staged 0% version': [
    {
      versions: [
        [1, 100],
        [2, 0],
      ],
      newest: 2,
    },
    /does not serve exactly one version at 100%/u,
  ],
  'a split rollout': [
    {
      versions: [
        [1, 90],
        [2, 10],
      ],
      newest: 2,
    },
    /does not serve exactly one version at 100%/u,
  ],
  'a deployment that is still settling': [
    { created: '2029-12-31T23:55:00Z' },
    /not yet 10 minutes old/u,
  ],
};

/**
 * Cloudflare double. Every target holds the slot and serves its one version,
 * unless `state(name, read)` overrides it for the n-th deployment read.
 */
function provider(state = () => undefined) {
  const puts = [];
  const reads = new Map();
  const current = new Map();
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const name = href.match(/\/scripts\/([^/?]+)/u)[1];
    if (init.method === 'PUT') {
      puts.push(name);
      return Response.json({ success: true });
    }
    if (href.endsWith('/settings')) return Response.json({});
    if (href.endsWith('/secrets'))
      return Response.json({
        result: [{ name: SLOT, type: 'secret_text', text: VALUE }],
      });
    if (href.endsWith('/deployments')) {
      reads.set(name, (reads.get(name) ?? 0) + 1);
      current.set(name, state(name, reads.get(name)) ?? {});
      const { versions = [[1, 100]], created = '2029-12-31T00:00:00Z' } =
        current.get(name);
      return Response.json({
        success: true,
        result: {
          deployments: [
            {
              id: id(900),
              created_on: created,
              versions: versions.map(([n, percentage]) => ({
                version_id: id(n),
                percentage,
              })),
            },
          ],
        },
      });
    }
    const newest = current.get(name)?.newest ?? 1;
    if (href.includes('/versions?'))
      return Response.json({
        success: true,
        result: {
          items: Array.from({ length: newest }, (_, index) => ({
            id: id(newest - index),
            number: newest - index,
          })),
        },
      });
    return Response.json({
      success: true,
      result: {
        id: href.split('/').at(-1),
        number: Number(href.slice(-12)),
        annotations: {
          'workers/triggered_by': 'upload',
          'workers/message': 'c'.repeat(40),
        },
        resources: {
          script: { etag: 'e1' },
          bindings: [{ type: 'secret_text', name: SLOT }],
        },
      },
    });
  };
  return { fetchImpl, puts, reads };
}

const options = ({ fetchImpl }) => ({
  env: { CLOUDFLARE_API_TOKEN: 't' },
  fetchImpl,
  contains: () => true,
  now: () => NOW,
  log: () => {},
});
const OPERATIONS = {
  mint: [
    (fake) =>
      writeWorkers(
        { ...plan(SLOT), refuseWhenBound: undefined },
        VALUE,
        options(fake)
      ),
    names,
  ],
  'switch to next': [
    (fake) => switchSigner(plan(SIGNER), 'next', options(fake)),
    switched,
  ],
};

test('only the coordination slot and signer require it of every target', () => {
  assert.equal(names.length, 41);
  assert.equal(switched.length, 39);
  for (const secret of Object.keys(SHARED_SECRETS))
    assert.equal(
      resolve(secret).newestServing,
      [SLOT, SIGNER].includes(secret) ? true : undefined,
      secret
    );
});

for (const [operation, [run, targets]] of Object.entries(OPERATIONS)) {
  test(`${operation}: each target is read before any write and again before its own`, async () => {
    const fake = provider();
    await run(fake);
    assert.deepEqual(fake.puts, targets);
    // `next` also reads each deferred satellite's serving bindings, once.
    const deferred =
      operation === 'switch to next'
        ? names.filter((name) => !switched.includes(name))
        : [];
    assert.deepEqual(
      [...fake.reads.keys()].sort(),
      [...targets, ...deferred].sort()
    );
    for (const name of targets) assert.ok(fake.reads.get(name) >= 2, name);
    for (const name of deferred) assert.equal(fake.reads.get(name), 1, name);
  });

  for (const [label, [state, message]] of Object.entries(STATES))
    test(`${operation}: ${label} on any one target refuses before any write`, async () => {
      for (const unready of targets) {
        const fake = provider((name) => (name === unready ? state : undefined));
        await assert.rejects(run(fake), (error) => {
          assert.match(error.message, message);
          assert.ok(error.message.startsWith(`${unready} `), error.message);
          return true;
        });
        assert.deepEqual(fake.puts, [], unready);
      }
    });

  test(`${operation}: an upload during the run stops it before that target`, async () => {
    const late = 'tuturuuu-chat';
    const fake = provider((name, read) =>
      name === late && read > 1 ? { newest: 2 } : undefined
    );
    await assert.rejects(run(fake), /tuturuuu-chat has a newer version/u);
    assert.ok(targets.indexOf(late) > 0);
    assert.deepEqual(fake.puts, targets.slice(0, targets.indexOf(late)));
  });
}

test('a deferred satellite in an unready state does not hold the switch', async () => {
  for (const unready of ['tuturuuu-lettin', 'tuturuuu-parley']) {
    assert.ok(names.includes(unready) && !switched.includes(unready));
    const fake = provider((name) =>
      name === unready ? { newest: 2 } : undefined
    );
    await switchSigner(plan(SIGNER), 'next', options(fake));
    assert.deepEqual(fake.puts, switched);
    assert.equal(fake.reads.get(unready), 1, unready);
  }
});

test('returning to the current signer is never held by a staged upload', async () => {
  const fake = provider(() => ({ newest: 2 }));
  await switchSigner(plan(SIGNER), 'current', options(fake));
  assert.deepEqual(fake.puts, switched);
  assert.equal(fake.reads.size, 0);
});

// Provider log --------------------------------------------------------------

const LINE =
  /^call (?:tuturuuu-[a-z0-9-]+|-) [a-z-]+ (?:\d{3}|no-response) \d+ms$/u;

test('a call line holds the Worker, operation, status and duration only', async () => {
  const lines = [];
  let clock = 0;
  const call = loggedFetch(
    async () => new Response(VALUE, { status: 201, statusText: VALUE }),
    (line) => lines.push(line),
    () => (clock += 7)
  );
  await call(
    'https://api.cloudflare.com/client/v4/accounts/a/workers/scripts/tuturuuu-chat/secrets',
    { method: 'PUT', body: VALUE, headers: { authorization: VALUE } }
  );
  assert.deepEqual(lines, ['call tuturuuu-chat secret-write 201 7ms']);
});

test('a value in any part of a call or its failure never reaches the line', async () => {
  const lines = [];
  const log = (line) => lines.push(line);
  const root = 'https://api.cloudflare.com/client/v4/accounts/a/workers';
  for (const url of [
    `${root}/scripts/${VALUE}/secrets`,
    `${root}/scripts/tuturuuu-${VALUE}/secrets`,
    `${root}/scripts/tuturuuu-chat/${VALUE}`,
    `${root}/scripts/tuturuuu-chat/versions/${VALUE}`,
    `${root}/domains?service=${encodeURIComponent(VALUE)}`,
    `https://ttr.gg/api/build-info?nonce=${encodeURIComponent(VALUE)}`,
  ]) {
    await loggedFetch(async () => new Response(VALUE), log)(url, {
      method: VALUE,
    });
    await assert.rejects(
      loggedFetch(async () => {
        throw new TypeError(VALUE);
      }, log)(url)
    );
    await loggedFetch(async () => ({ status: VALUE }), log)(url);
  }
  assert.equal(lines.length, 18);
  for (const line of lines) {
    assert.match(line, LINE);
    assert.ok(
      !line.includes(VALUE) && !line.includes(VALUE.slice(0, 16)),
      line
    );
  }
  assert.ok(lines.some((line) => line.includes('no-response')));
});

test('every call the CLI makes is logged under a known operation', async () => {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(String(line));
  const fake = provider();
  try {
    await main(['verify', SLOT, 'production'], {
      env: { CLOUDFLARE_API_TOKEN: 't' },
      fetchImpl: fake.fetchImpl,
    });
  } finally {
    console.log = original;
  }
  const calls = lines.filter((line) => line.startsWith('call '));
  assert.equal(calls.length, names.length);
  for (const line of calls) {
    assert.match(line, LINE);
    assert.match(line, / secret-list 200 /u);
  }
  assert.ok(!lines.join('\n').includes(VALUE));
  assert.deepEqual(describeCall('https://example.com/x'), {
    worker: '-',
    operation: 'other',
  });
});

// Job limit -----------------------------------------------------------------

test('only a production write may run for 30 minutes', () => {
  const { write } = readWorkflow('shared-secret-write.yaml', {
    raw: true,
  }).jobs;
  assert.equal(
    write['timeout-minutes'],
    "${{ inputs.environment == 'production' && 30 || 10 }}"
  );
});
