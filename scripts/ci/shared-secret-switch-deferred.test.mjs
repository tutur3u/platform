// GH-446 (Security Desk E110(a)): satellites the signer switch leaves out.
// A deferred Worker stays a slot holder, so it verifies `next` tokens, but it
// keeps signing with `current`: the switch reads that it still holds the slot,
// never writes it and logs it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  COORDINATION_SWITCH_DEFERRED,
  switchDeferredWorkers,
} from './app-coordination-inventory.mjs';
import { formatRotationPlan } from './shared-secret-rotation.mjs';
import { switchSigner } from './shared-secret.mjs';
import { resolveSharedSecret } from './shared-secret-targets.mjs';

const repoRoot = join(import.meta.dirname, '../..');
const SLOT = 'APP_COORDINATION_TOKEN_NEXT_SECRET';
const SIGNER = 'APP_COORDINATION_TOKEN_SIGNER';
const NOW = Date.parse('2030-01-01T00:00:00Z');
const DEFERRED = ['tuturuuu-lettin', 'tuturuuu-parley'];
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const resolve = (secret) =>
  resolveSharedSecret({ secret, environment: 'production', root: repoRoot });
const names = (plan) => plan.workers.map(({ name }) => name);
const plan = () => ({
  ...resolve(SIGNER),
  blockers: [],
  unrouted: [],
  webDelegated: [],
});

/**
 * Cloudflare double: every Worker serves its one version, released from a
 * commit, and holds the slot on its newest and serving versions unless
 * `lacking` names it. `signing` names
 * Workers whose newest version also binds the switch as a secret;
 * `serving` maps Workers to the binding type under which their serving
 * version binds it. `split` names Workers serving a second version, at 50%,
 * that lacks the slot; `splitSigning` names Workers serving a second version
 * that holds the slot and binds the switch. `refuse` names Workers no request may touch.
 */
function provider({
  lacking = [],
  signing = [],
  serving = {},
  split = [],
  splitSigning = [],
  refuse = [],
} = {}) {
  const puts = [];
  const deployments = new Set();
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const name = href.match(/\/scripts\/([^/?]+)/u)[1];
    if (refuse.includes(name)) throw new Error(`request touched ${name}`);
    if (init.method === 'PUT') {
      puts.push(name);
      return Response.json({ success: true });
    }
    if (href.endsWith('/settings')) return Response.json({});
    if (href.endsWith('/secrets'))
      return Response.json({
        result: [
          ...(lacking.includes(name)
            ? []
            : [{ name: SLOT, type: 'secret_text' }]),
          ...(signing.includes(name)
            ? [{ name: SIGNER, type: 'secret_text' }]
            : []),
        ],
      });
    if (href.endsWith('/deployments')) {
      deployments.add(name);
      return Response.json({
        success: true,
        result: {
          deployments: [
            {
              id: id(900),
              created_on: '2029-12-31T00:00:00Z',
              versions: [...split, ...splitSigning].includes(name)
                ? [
                    { version_id: id(1), percentage: 50 },
                    { version_id: id(2), percentage: 50 },
                  ]
                : [{ version_id: id(1), percentage: 100 }],
            },
          ],
        },
      });
    }
    if (href.includes('/versions?'))
      return Response.json({
        success: true,
        result: { items: [{ id: id(1), number: 1 }] },
      });
    const version = href.match(/\/versions\/([0-9a-f-]{36})$/u)?.[1] ?? id(1);
    const second = version === id(2);
    const slot =
      !lacking.includes(name) && (!second || splitSigning.includes(name));
    return Response.json({
      success: true,
      result: {
        id: version,
        number: 1,
        annotations: {
          'workers/triggered_by': 'upload',
          'workers/message': 'c'.repeat(40),
        },
        resources: {
          script: { etag: 'e1' },
          bindings: [
            ...(slot ? [{ name: SLOT, type: 'secret_text' }] : []),
            ...(serving[name] ? [{ name: SIGNER, type: serving[name] }] : []),
            ...(second && splitSigning.includes(name)
              ? [{ name: SIGNER, type: 'secret_text' }]
              : []),
          ],
        },
      },
    });
  };
  return { fetchImpl, puts, deployments };
}

const options = ({ fetchImpl }, lines = []) => ({
  env: { CLOUDFLARE_API_TOKEN: 't' },
  fetchImpl,
  contains: () => true,
  now: () => NOW,
  log: (line) => lines.push(line),
});

test('lettin and parley hold the slot and are left out of the switch only', () => {
  assert.deepEqual(Object.keys(COORDINATION_SWITCH_DEFERRED), [
    'lettin',
    'parley',
  ]);
  const slot = resolve(SLOT);
  const signer = resolve(SIGNER);
  assert.deepEqual(
    signer.deferred.map(({ worker }) => worker),
    DEFERRED
  );
  assert.equal(slot.deferred, undefined);
  assert.equal(names(slot).length, 41);
  assert.deepEqual(
    names(slot).filter((name) => !DEFERRED.includes(name)),
    names(signer)
  );
  for (const worker of DEFERRED) assert.ok(names(slot).includes(worker));
});

test('next reads the serving deployment of each deferred Worker but never writes it', async () => {
  const fake = provider();
  const lines = [];
  await switchSigner(plan(), 'next', options(fake, lines));
  assert.deepEqual(fake.puts, names(plan()));
  for (const worker of DEFERRED) {
    assert.ok(!fake.puts.includes(worker), worker);
    assert.ok(fake.deployments.has(worker), worker);
    assert.ok(
      lines.some((line) =>
        line.startsWith(
          `deferred ${worker} not written, keeps signing with current`
        )
      ),
      worker
    );
  }
});

test('next is refused before any write while a deferred Worker lacks the slot', async () => {
  for (const worker of DEFERRED) {
    const fake = provider({ lacking: [worker] });
    await assert.rejects(
      switchSigner(plan(), 'next', options(fake)),
      new RegExp(`deferred Worker ${worker} serves no ${SLOT}`, 'u')
    );
    assert.deepEqual(fake.puts, []);
  }
});

test('next is refused while any serving version of a deferred Worker lacks the slot', async () => {
  for (const worker of DEFERRED) {
    const fake = provider({ split: [worker] });
    await assert.rejects(
      switchSigner(plan(), 'next', options(fake)),
      new RegExp(`deferred Worker ${worker} serves no ${SLOT}`, 'u')
    );
    assert.deepEqual(fake.puts, []);
  }
});

test('next is refused while one serving version of a split deferred Worker binds the switch', async () => {
  for (const worker of DEFERRED) {
    const fake = provider({ splitSigning: [worker] });
    await assert.rejects(
      switchSigner(plan(), 'next', options(fake)),
      new RegExp(
        `deferred Worker ${worker} serves a version binding ${SIGNER}; it would not keep signing with current`,
        'u'
      )
    );
    assert.deepEqual(fake.puts, []);
  }
});

test('returning to current never writes a deferred Worker and needs no slot', async () => {
  const fake = provider({ lacking: DEFERRED });
  await switchSigner(plan(), 'current', options(fake));
  assert.deepEqual(fake.puts, names(plan()));
});

test('next is refused before any write while the newest version of a deferred Worker binds the switch (K6)', async () => {
  for (const worker of DEFERRED) {
    const fake = provider({ signing: [worker] });
    await assert.rejects(
      switchSigner(plan(), 'next', options(fake)),
      new RegExp(
        `deferred Worker ${worker} already binds ${SIGNER} on its newest version; it would not keep signing with current`,
        'u'
      )
    );
    assert.deepEqual(fake.puts, []);
  }
});

test('next is refused while only the serving version of a deferred Worker binds the switch, as any binding type (K6)', async () => {
  for (const worker of DEFERRED)
    for (const type of ['secret_text', 'plain_text']) {
      const fake = provider({ serving: { [worker]: type } });
      await assert.rejects(
        switchSigner(plan(), 'next', options(fake)),
        new RegExp(
          `deferred Worker ${worker} serves a version binding ${SIGNER}; it would not keep signing with current`,
          'u'
        )
      );
      assert.deepEqual(fake.puts, []);
    }
});

test('returning to current never sends a request about a deferred Worker', async () => {
  const fake = provider({ refuse: DEFERRED });
  await switchSigner(plan(), 'current', options(fake));
  assert.deepEqual(fake.puts, names(plan()));
});

test('returning to current is never held by a deferred Worker binding the switch', async () => {
  const fake = provider({
    signing: DEFERRED,
    serving: Object.fromEntries(
      DEFERRED.map((worker) => [worker, 'secret_text'])
    ),
  });
  await switchSigner(plan(), 'current', options(fake));
  assert.deepEqual(fake.puts, names(plan()));
});

test('a plan listing a deferred Worker as a target is refused before any write', async () => {
  const fake = provider();
  const listed = {
    ...plan(),
    workers: [
      ...plan().workers,
      {
        name: DEFERRED[0],
        binding: SIGNER,
        type: 'secret_text',
        group: 'peer',
      },
    ],
  };
  for (const selection of ['next', 'current']) {
    // K5: the refusal holds for both selections, not only next.
    await assert.rejects(
      switchSigner(listed, selection, options(fake)),
      new RegExp(`${DEFERRED[0]} is deferred but listed`, 'u')
    );
    assert.deepEqual(fake.puts, []);
  }
});

test('the plan names each deferred Worker; the slot plan names none', () => {
  const text = formatRotationPlan(resolve(SIGNER));
  for (const worker of DEFERRED)
    assert.match(
      text,
      new RegExp(
        `deferred: ${worker} holds the slot but keeps signing with current`,
        'u'
      )
    );
  assert.doesNotMatch(formatRotationPlan(resolve(SLOT)), /deferred:/u);
});

test('only a coordination satellite without a slot floor can be deferred', () => {
  assert.throws(
    () => switchDeferredWorkers({ hive: 'x' }),
    /deferred app hive is not a coordination satellite/u
  );
  assert.throws(
    () => switchDeferredWorkers({ worlds: 'x' }),
    /deferred app worlds has a slot floor/u
  );
  assert.deepEqual(switchDeferredWorkers({}), []);
});
