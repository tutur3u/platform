// A verifier shown, as deployed, to resolve the accept-only slot keeps a
// floor: the slot mint and `switch ... next` read the release behind its one
// serving version and refuse unless that release contains the floor.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  COORDINATION_SATELLITES,
  COORDINATION_SLOT_FLOORS,
  COORDINATION_SLOT_IGNORING,
} from './app-coordination-inventory.mjs';
import { floorRelease, MAX_SECRET_CHAIN } from './shared-secret-floor.mjs';
import { formatRotationPlan } from './shared-secret-rotation.mjs';
import { switchSigner, writeWorkers } from './shared-secret.mjs';
import { resolveSharedSecret } from './shared-secret-targets.mjs';

const repoRoot = join(import.meta.dirname, '../..');
const SIGNER = 'APP_COORDINATION_TOKEN_SIGNER';
const SLOT = 'APP_COORDINATION_TOKEN_NEXT_SECRET';
const VALUE = 'Zk9Qd2xjTnJ0eUh2bUJxMVd6U2Y4a0xwRDNhRzVqVXhNYzJPdkVuQTdyS2g=';
const { source, floor } = COORDINATION_SLOT_FLOORS.worlds;
const name = 'tuturuuu-worlds';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEPLOYMENT = id(900);
const RELEASE = 'b'.repeat(40);
// Far from the wall clock, so a check that ignores `now` reads differently.
const NOW = Date.parse('2030-01-01T00:00:00Z');
const SETTLED = '2029-12-31T00:00:00Z';

const upload = (number, message = RELEASE, etag = 'e1') => ({
  id: id(number),
  number,
  annotations: {
    'workers/triggered_by': 'upload',
    ...(message !== null && { 'workers/message': message }),
  },
  resources: {
    script: { etag },
    bindings: [{ type: 'secret_text', name: SLOT }],
  },
});
const secret = (number, etag = 'e1') => ({
  id: id(number),
  number,
  annotations: { 'workers/triggered_by': 'secret' },
  resources: {
    script: { etag },
    bindings: [{ type: 'secret_text', name: SLOT }],
  },
});

/**
 * Cloudflare double for Worlds. `versions` lists every version, newest first.
 * `deployments(n)` answers the n-th deployment read, `listed(n)` the n-th
 * version list read and `answer(id)` a version read; by default one settled
 * deployment serves the newest. The list honours `per_page`; `envelope`
 * adds fields to every response.
 */
function worlds({
  versions = [upload(1)],
  deployments = () => ({
    id: DEPLOYMENT,
    created_on: SETTLED,
    versions: [{ version_id: versions[0].id, percentage: 100 }],
  }),
  listed = () => versions,
  answer = (wanted) => versions.find((version) => version.id === wanted),
  envelope = {},
} = {}) {
  const reply = (body) =>
    Response.json({ success: true, ...body, ...envelope });
  let deploymentReads = 0;
  let listReads = 0;
  return async (href) => {
    if (href.endsWith('/deployments')) {
      const deployment = deployments(++deploymentReads);
      return reply({ result: { deployments: deployment ? [deployment] : [] } });
    }
    const perPage = href.match(/\/versions\?per_page=(\d+)$/u)?.[1];
    if (perPage)
      return reply({
        result: {
          items: listed(++listReads)
            .slice(0, Number(perPage))
            .map(({ id, number }) => ({ id, number })),
        },
      });
    const wanted = href.match(/\/versions\/([^/?]+)$/u)?.[1];
    assert.ok(wanted, href);
    return reply({ result: answer(wanted) ?? {} });
  };
}

const read = (fetchWorlds, options = {}) =>
  floorRelease({
    token: 't',
    name,
    app: 'worlds',
    now: () => NOW,
    fetchImpl: (url) => fetchWorlds(String(url)),
    ...options,
  });

// The change that made the resolver match the signer literally.
const LITERAL_SIGNER = 'ff33620a47369526dec8311cf3f404dab6909eda';

test('each floored verifier is a target whose floor resolves the slot', (t) => {
  assert.deepEqual(Object.keys(COORDINATION_SLOT_FLOORS), [
    'mastermind',
    'worlds',
  ]);
  const resolves = /= resolveCoordinationSecrets\(env\);/u;
  const entries = Object.entries(COORDINATION_SLOT_FLOORS).map(
    ([app, entry]) => ({
      worker: COORDINATION_SATELLITES[app].worker,
      app,
      ...entry,
    })
  );
  for (const entry of entries) {
    assert.ok(!Object.hasOwn(COORDINATION_SLOT_IGNORING, entry.app));
    assert.equal(entry.worker, `tuturuuu-${entry.app}`);
    assert.match(entry.floor, /^[0-9a-f]{40}$/u);
    assert.match(readFileSync(join(repoRoot, entry.source), 'utf8'), resolves);
  }
  for (const secretName of [SLOT, SIGNER]) {
    const resolved = resolveSharedSecret({
      secret: secretName,
      environment: 'production',
      root: repoRoot,
    });
    assert.deepEqual(resolved.slotFloors, entries);
    const printed = formatRotationPlan(resolved);
    for (const entry of entries) {
      // It stays a target: the floor adds a check, not an exit.
      assert.ok(resolved.workers.some(({ name }) => name === entry.worker));
      assert.ok(
        printed.includes(
          `slot floor: ${secretName === SIGNER ? 'next' : 'the mint'} is refused unless ${entry.worker} serves its newest version, released from a commit containing ${entry.floor.slice(0, 10)}`
        )
      );
    }
  }
  const git = (...args) =>
    spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  for (const entry of entries) {
    if (git('cat-file', '-e', `${entry.floor}^{commit}`).status !== 0)
      return t.skip(`the ${entry.app} floor is not in this checkout`);
    assert.match(
      git('show', `${entry.floor}:${entry.source}`).stdout,
      resolves
    );
    assert.equal(
      git('merge-base', '--is-ancestor', LITERAL_SIGNER, entry.floor).status,
      0,
      `${entry.app} floor predates the literal signer match`
    );
  }
});

test('the release is read through contiguous secret versions to the upload', async () => {
  assert.equal(await read(worlds()), RELEASE);
  assert.equal(
    await read(worlds({ versions: [upload(1, `worlds ${RELEASE}`)] })),
    RELEASE
  );
  const chain = [secret(4), secret(3), upload(2), upload(1, 'c'.repeat(40))];
  assert.equal(await read(worlds({ versions: chain })), RELEASE);
  // The longest chain read still reaches its upload on the first page.
  const longest = Array.from({ length: MAX_SECRET_CHAIN }, (_, index) =>
    secret(MAX_SECRET_CHAIN + 1 - index)
  );
  assert.equal(
    await read(worlds({ versions: [...longest, upload(1)] })),
    RELEASE
  );
});

test('an unproven serving release refuses', async () => {
  const serve = (versions) => () => ({
    id: DEPLOYMENT,
    created_on: SETTLED,
    versions,
  });
  const long = Array.from({ length: MAX_SECRET_CHAIN + 1 }, (_, index) =>
    secret(MAX_SECRET_CHAIN + 2 - index)
  );
  const refusals = [
    [
      {
        deployments: serve([
          { version_id: id(1), percentage: 90 },
          { version_id: id(2), percentage: 10 },
        ]),
      },
      /does not serve exactly one version at 100%/u,
    ],
    [
      {
        deployments: serve([
          { version_id: id(1), percentage: 100 },
          { version_id: id(2), percentage: 0 },
        ]),
      },
      /does not serve exactly one version at 100%/u,
    ],
    [
      {
        deployments: () => ({
          id: DEPLOYMENT,
          created_on: '2029-12-31T23:55:00Z',
          versions: [{ version_id: id(1), percentage: 100 }],
        }),
      },
      /not yet 10 minutes old/u,
    ],
    [
      {
        versions: [upload(2), upload(1)],
        deployments: serve([{ version_id: id(1), percentage: 100 }]),
      },
      /has a newer version than the one it serves/u,
    ],
    [
      {
        deployments: serve([{ version_id: id(1), percentage: 50 }]),
      },
      /does not serve exactly one version at 100%/u,
    ],
    [{ deployments: () => undefined }, /does not serve exactly one version/u],
    [
      { deployments: serve([{ version_id: 'v1', percentage: 100 }]) },
      /does not serve exactly one version/u,
    ],
    [{ envelope: { success: false } }, /did not succeed/u],
    [{ envelope: { success: undefined } }, /did not succeed/u],
    [
      {
        deployments: () => ({
          id: 'd1',
          created_on: SETTLED,
          versions: [{ version_id: id(1), percentage: 100 }],
        }),
      },
      /does not serve exactly one version/u,
    ],
    [{ envelope: { result_info: { page: 2 } } }, /are unreadable/u],
    [{ listed: () => [] }, /versions of tuturuuu-worlds are unreadable/u],
    [
      {
        versions: [upload(1)],
        listed: () => [upload(1), upload(2)],
      },
      /are unreadable/u,
    ],
    [
      {
        versions: [secret(2), upload(1)],
        listed: () => [secret(2), { ...upload(1), number: 2 }],
      },
      /are unreadable/u,
    ],
    [
      { answer: () => ({ ...upload(1), number: 4 }) },
      /does not match its listing/u,
    ],
    [
      {
        versions: [secret(2), upload(1)],
        answer: (wanted) =>
          wanted === id(1) ? { ...upload(1), number: 0 } : secret(2),
      },
      /does not carry the code/u,
    ],
    [
      { versions: [secret(2, null), upload(1, RELEASE, null)] },
      /does not carry the code/u,
    ],
    [
      { versions: [secret(2, ''), upload(1, RELEASE, '')] },
      /does not carry the code/u,
    ],
    [
      {
        versions: [
          {
            ...upload(1),
            annotations: {
              'workers/triggered_by': 'rollback',
              'workers/message': RELEASE,
            },
          },
        ],
      },
      /names no release commit/u,
    ],
    [{ answer: () => ({ ...upload(1), id: id(7) }) }, /does not match/u],
    [{ versions: [secret(2, 'e2'), upload(1)] }, /does not carry the code/u],
    [{ versions: [secret(3), upload(1)] }, /has no listed parent/u],
    [{ versions: [...long, upload(1)] }, /more than 8 secret versions/u],
    [{ versions: [upload(1, null)] }, /names no release commit/u],
    [{ versions: [upload(1, RELEASE.slice(0, 12))] }, /names no release/u],
    [{ versions: [upload(1, `galaxy ${RELEASE}`)] }, /names no release/u],
    [
      {
        deployments: (n) => ({
          id: n === 1 ? DEPLOYMENT : id(901),
          created_on: SETTLED,
          versions: [{ version_id: id(1), percentage: 100 }],
        }),
      },
      /changed its serving deployment/u,
    ],
    [
      {
        versions: [upload(1)],
        listed: (n) => (n === 1 ? [upload(1)] : [upload(2), upload(1)]),
      },
      /has a newer version than the one it serves/u,
    ],
  ];
  for (const [options, reason] of refusals)
    await assert.rejects(read(worlds(options)), reason);
});

/**
 * Every target exists and holds the slot; Worlds answers from `fetchWorlds`,
 * every other target from `healthy`, a settled release by default, and `puts` records the Workers written, in order.
 */
function provider(fetchWorlds, healthy = worlds()) {
  const puts = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const target = decodeURIComponent(href.match(/\/scripts\/([^/?]+)/u)[1]);
    if (init.method === 'PUT') {
      puts.push(target);
      return Response.json({ success: true });
    }
    if (href.endsWith('/settings')) return Response.json({});
    if (href.endsWith('/secrets'))
      return Response.json({ result: [{ name: SLOT, type: 'secret_text' }] });
    return target === name ? fetchWorlds(href) : healthy(href);
  };
  return { fetchImpl, puts };
}

const plan = (secretName) => ({
  ...resolveSharedSecret({
    secret: secretName,
    environment: 'production',
    root: repoRoot,
  }),
  blockers: [],
  unrouted: [],
  webDelegated: [],
});
const options = ({ fetchImpl }, contains = () => true) => ({
  env: { CLOUDFLARE_API_TOKEN: 't' },
  fetchImpl,
  contains,
  now: () => NOW,
  log: () => {},
});

test('next is refused unless Worlds serves a release containing its floor, current is not', async () => {
  const signer = plan(SIGNER);
  const older = provider(worlds());
  const asked = [];
  await assert.rejects(
    switchSigner(
      signer,
      'next',
      options(older, (ancestor, commit) => {
        asked.push([ancestor, commit]);
        return ancestor !== floor;
      })
    ),
    new RegExp(`${name} serves a release not shown to contain ${floor}`, 'u')
  );
  assert.deepEqual(asked, [
    [COORDINATION_SLOT_FLOORS.mastermind.floor, RELEASE],
    [floor, RELEASE],
  ]);
  assert.deepEqual(older.puts, []);

  // The release is matched under the Worlds prefix and read at `now`.
  const prefixed = worlds({
    versions: [secret(2), upload(1, `worlds ${RELEASE}`)],
  });
  const current = provider(prefixed);
  await switchSigner(signer, 'next', options(current));
  assert.deepEqual(
    current.puts,
    signer.workers.map((worker) => worker.name)
  );

  // Returning to the current signer never reads Worlds.
  const rollback = provider(() => assert.fail('Worlds read on current'));
  await switchSigner(
    signer,
    'current',
    options(rollback, () => false)
  );
  assert.equal(rollback.puts.length, signer.workers.length);
});

test('Mastermind below its floor refuses the mint and next before any write', async () => {
  const below = (ancestor) =>
    ancestor !== COORDINATION_SLOT_FLOORS.mastermind.floor;
  for (const run of [
    (fake) => switchSigner(plan(SIGNER), 'next', options(fake, below)),
    (fake) => writeWorkers(plan(SLOT), VALUE, options(fake, below)),
  ]) {
    const fake = provider(worlds());
    await assert.rejects(
      run(fake),
      /tuturuuu-mastermind serves a release not shown to contain dad90309ac/u
    );
    assert.deepEqual(fake.puts, []);
  }
});

test('Worlds is read again right before its own write', async () => {
  const signer = plan(SIGNER);
  // Settled for the first check, then a staged upload appears.
  const changed = provider(
    worlds({
      deployments: (n) => ({
        id: DEPLOYMENT,
        created_on: SETTLED,
        versions: [
          { version_id: id(1), percentage: 100 },
          ...(n > 2 ? [{ version_id: id(2), percentage: 0 }] : []),
        ],
      }),
    })
  );
  await assert.rejects(
    switchSigner(signer, 'next', options(changed)),
    /does not serve exactly one version at 100%/u
  );
  const order = signer.workers.map((worker) => worker.name);
  assert.ok(order.indexOf(name) > 0);
  assert.deepEqual(changed.puts, order.slice(0, order.indexOf(name)));
});

test('the slot mint refuses before any write while Worlds is below its floor', async () => {
  const slot = plan(SLOT);
  const staged = provider(
    worlds({
      versions: [upload(2), upload(1)],
      deployments: () => ({
        id: DEPLOYMENT,
        created_on: SETTLED,
        versions: [{ version_id: id(1), percentage: 100 }],
      }),
    })
  );
  await assert.rejects(
    writeWorkers(slot, VALUE, options(staged)),
    /has a newer version than the one it serves/u
  );
  assert.deepEqual(staged.puts, []);
  const older = provider(worlds());
  await assert.rejects(
    writeWorkers(
      slot,
      VALUE,
      options(older, () => false)
    ),
    /not shown to contain/u
  );
  assert.deepEqual(older.puts, []);
  // A staged upload after the first read stops the mint before Worlds.
  const changed = provider(
    worlds({
      deployments: (n) => ({
        id: DEPLOYMENT,
        created_on: SETTLED,
        versions: [
          { version_id: id(1), percentage: 100 },
          ...(n > 2 ? [{ version_id: id(2), percentage: 0 }] : []),
        ],
      }),
    })
  );
  await assert.rejects(
    writeWorkers(slot, VALUE, options(changed)),
    /does not serve exactly one version at 100%/u
  );
  const order = slot.workers.map((worker) => worker.name);
  assert.deepEqual(changed.puts, order.slice(0, order.indexOf(name)));
  const ready = provider(worlds());
  await writeWorkers(slot, VALUE, options(ready));
  assert.deepEqual(
    ready.puts,
    slot.workers.map((worker) => worker.name)
  );
});
