// GH-446 rollback floor guard (Desk e E195(3)): unit tests per refusal
// branch for the guard and its serving and wave-1 inputs, plus mutants that
// prove each check is load-bearing. Publisher wiring is covered in
// rollback-floor-guard-wiring.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  LIVE,
  lets,
  mutant,
  refused,
  SIGNED,
  UNSIGNED,
  VERSION,
} from './rollback-floor-guard-test-helper.mjs';
import {
  assertRollbackAllowed,
  refuseUnguardedRollback,
  ROLLBACK_FLOOR_GUARD_ACTIVE,
  ROLLBACK_SIGNER_SECRET,
  ROLLBACK_SOURCE_FLOOR,
  RollbackRefusedError,
  rollbackFloorGuard,
} from './rollback-floor-guard.mjs';
import { wave1RollbackGuard } from './wave1-rollback-guard.mjs';

const allowedInput = (overrides = {}) => ({
  sourceSha: LIVE,
  versionId: VERSION,
  isDescendant: async (floor, sha) =>
    floor === ROLLBACK_SOURCE_FLOOR && sha === LIVE,
  readVersion: async (id) => (id === VERSION ? SIGNED : null),
  ...overrides,
});

test('the guard is on and pinned to the E46 floor and the step-4 signer', () => {
  assert.equal(ROLLBACK_FLOOR_GUARD_ACTIVE, true);
  assert.equal(
    ROLLBACK_SOURCE_FLOOR,
    '1647144d9ff0d779e80a4aae6ef11c7ece95655d'
  );
  assert.equal(ROLLBACK_SIGNER_SECRET, 'APP_COORDINATION_TOKEN_SIGNER');
});

test('a pre-image at or after the floor that binds the signer may roll back', async () => {
  await assertRollbackAllowed(allowedInput());
});

const throwing = (message) => async () => {
  throw new Error(message);
};

for (const [name, overrides, pattern] of [
  ['an unknown source SHA', { sourceSha: undefined }, /source SHA is unknown/],
  ['a malformed source SHA', { sourceSha: 'abc123' }, /source SHA is unknown/],
  [
    'a source before the floor',
    { isDescendant: async () => false },
    /is not 1647144d9ff0d779e80a4aae6ef11c7ece95655d or a descendant/,
  ],
  [
    'a truthy ancestry answer that is not true',
    { isDescendant: async () => 'yes' },
    /or a descendant/,
  ],
  [
    'an ancestry read that fails',
    { isDescendant: throwing('compare 502') },
    /could not be read/,
  ],
  ['an unknown version', { versionId: '' }, /version is unknown/],
  ['a missing version', { versionId: undefined }, /version is unknown/],
  [
    'a version without the signer',
    { readVersion: async () => UNSIGNED },
    /does not bind APP_COORDINATION_TOKEN_SIGNER/,
  ],
  [
    'the signer as a plain-text binding',
    {
      readVersion: async () => ({
        resources: {
          bindings: [{ type: 'plain_text', name: ROLLBACK_SIGNER_SECRET }],
        },
      }),
    },
    /does not bind/,
  ],
  [
    'a version with no bindings',
    { readVersion: async () => ({}) },
    /does not bind/,
  ],
  [
    'a version read that fails',
    { readVersion: throwing('403') },
    /could not be read/,
  ],
])
  test(`refuses ${name}`, async () => {
    await assert.rejects(
      assertRollbackAllowed(allowedInput(overrides)),
      refused(pattern)
    );
  });

test('a pre-image before the floor is refused without reading its version', async () => {
  let reads = 0;
  await assert.rejects(
    assertRollbackAllowed(
      allowedInput({
        isDescendant: async () => false,
        readVersion: async () => {
          reads += 1;
          return SIGNED;
        },
      })
    ),
    RollbackRefusedError
  );
  assert.equal(reads, 0);
});

test('only an explicit off switch skips the checks', async () => {
  await assertRollbackAllowed({ active: false });
  await assert.rejects(
    assertRollbackAllowed({ active: 'false' }),
    RollbackRefusedError
  );
});

test('refuseUnguardedRollback refuses every rollback', async () => {
  await assert.rejects(
    refuseUnguardedRollback(),
    refused(/no rollback floor guard/)
  );
});

// serving-workers and satellite: the receipt's last `source` step and its
// `rollbackVersion`, ancestry from git.
function servingGuard({ receipt, isAncestor, detail = SIGNED } = {}) {
  const calls = { ancestry: [], versions: [] };
  const guard = rollbackFloorGuard({
    cf: {
      versionDetail: async (worker, id) => {
        calls.versions.push([worker, id]);
        return detail;
      },
    },
    worker: 'tuturuuu-chat',
    receipt:
      receipt === undefined
        ? {
            steps: [
              { step: 'source', live: 'c'.repeat(40) },
              { step: 'stage' },
              { step: 'source', live: LIVE },
            ],
            rollbackVersion: VERSION,
          }
        : receipt,
    isAncestor:
      isAncestor === undefined
        ? (ancestor, descendant) => {
            calls.ancestry.push([ancestor, descendant]);
            return true;
          }
        : isAncestor,
  });
  return { guard, calls };
}

test('the serving guard checks the last recorded source and the rollback version', async () => {
  const { guard, calls } = servingGuard();
  await guard();
  assert.deepEqual(calls.ancestry, [[ROLLBACK_SOURCE_FLOOR, LIVE]]);
  assert.deepEqual(calls.versions, [['tuturuuu-chat', VERSION]]);
});

for (const [name, setup, pattern] of [
  ['no receipt', { receipt: null }, /source SHA is unknown/],
  [
    'a receipt without a source step',
    { receipt: { steps: [], rollbackVersion: VERSION } },
    /source SHA is unknown/,
  ],
  [
    'a receipt without a rollback version',
    { receipt: { steps: [{ step: 'source', live: LIVE }] } },
    /version is unknown/,
  ],
  ['no ancestry check', { isAncestor: null }, /or a descendant/],
  [
    'an ancestry answer of "true"',
    { isAncestor: () => 'true' },
    /or a descendant/,
  ],
  ['a non-descendant source', { isAncestor: () => false }, /or a descendant/],
  ['an unsigned pre-image', { detail: UNSIGNED }, /does not bind/],
])
  test(`the serving guard refuses ${name}`, async () => {
    await assert.rejects(servingGuard(setup).guard(), refused(pattern));
  });

test('the serving guard trusts build-info only for a hand upload pinned to its commit', async () => {
  const receipt = (pin) => ({
    steps: [
      { step: 'hand-uploaded-baseline-accepted', live: LIVE, ...pin },
      { step: 'source', live: LIVE },
    ],
    rollbackVersion: VERSION,
  });
  await servingGuard({ receipt: receipt({ commit: LIVE }) }).guard();
  // Without a commit the build-info commit belongs to another app.
  await assert.rejects(
    servingGuard({ receipt: receipt({}) }).guard(),
    refused(/a hand upload and its source is unknown.*rollbackVersion/)
  );
});

// wave-1: the preflight's serving SHA, the recorded rollback deployment and
// GitHub's compare of the floor with that SHA.
// One unbounded fetcher for both reads, as the publisher passes it.
function versionOrCompare(urls, status, detail) {
  return async (url, options) => {
    assert.ok(options.signal, 'every guard read carries its own timeout');
    assert.equal(options.signal.aborted, false, 'a guard read starts live');
    if (url.startsWith('https://api.example/script/versions/')) {
      assert.equal(options.headers.Authorization, 'Bearer topology-fixture');
      urls.provider.push(url);
      return Response.json({ success: detail !== null, result: detail });
    }
    urls.compare.push(url);
    return Response.json(comparisonFor(url, status));
  };
}

function wave1Guard({ status = 'ahead', record, detail = SIGNED } = {}) {
  const urls = { compare: [], provider: [] };
  const guard = wave1RollbackGuard(
    { GITHUB_REPOSITORY: 'fixture/repo', GITHUB_TOKEN: 'github-fixture' },
    record ?? {
      servingSha: LIVE,
      rollback: { versions: [{ version_id: VERSION, percentage: 100 }] },
    },
    versionOrCompare(urls, status, detail),
    'topology-fixture',
    'https://api.example/script'
  );
  return { guard, urls };
}

// `identical` means the serving SHA is the floor itself.
for (const [status, servingSha] of [
  ['ahead', LIVE],
  ['identical', ROLLBACK_SOURCE_FLOOR],
])
  test(`the wave-1 guard allows a serving SHA ${status} of the floor`, async () => {
    const { guard, urls } = wave1Guard({
      status,
      record: {
        servingSha,
        rollback: { versions: [{ version_id: VERSION, percentage: 100 }] },
      },
    });
    await guard();
    assert.equal(urls.compare.length, 1);
    assert.ok(
      urls.compare[0].includes(
        `/compare/${ROLLBACK_SOURCE_FLOOR}...${servingSha}`
      )
    );
    assert.deepEqual(urls.provider, [
      `https://api.example/script/versions/${VERSION}`,
    ]);
  });

for (const [name, setup, pattern] of [
  ['a serving SHA behind the floor', { status: 'behind' }, /or a descendant/],
  [
    'a serving SHA diverged from the floor',
    { status: 'diverged' },
    /or a descendant/,
  ],
  [
    'a split rollback deployment',
    {
      record: {
        servingSha: LIVE,
        rollback: {
          versions: [
            { version_id: VERSION, percentage: 90 },
            { version_id: 'x', percentage: 10 },
          ],
        },
      },
    },
    /version is unknown/,
  ],
  [
    'an unproven serving SHA',
    {
      record: {
        rollback: { versions: [{ version_id: VERSION, percentage: 100 }] },
      },
    },
    /source SHA is unknown/,
  ],
  ['an unsigned serving version', { detail: UNSIGNED }, /does not bind/],
  ['an unreadable serving version', { detail: null }, /could not be read/],
])
  test(`the wave-1 guard refuses ${name}`, async () => {
    await assert.rejects(wave1Guard(setup).guard(), refused(pattern));
  });

// The wave-1 guard reads with the unbounded fetcher and its own request
// timeouts; an allowed pre-image reads one compare and one version.
test('the wave-1 guard allows with one compare and one version read', async () => {
  const urls = { compare: [], provider: [] };
  const inner = versionOrCompare(urls, 'ahead', SIGNED);
  const guard = wave1RollbackGuard(
    { GITHUB_REPOSITORY: 'fixture/repo', GITHUB_TOKEN: 'github-fixture' },
    {
      servingSha: LIVE,
      rollback: { versions: [{ version_id: VERSION, percentage: 100 }] },
    },
    inner,
    'topology-fixture',
    'https://api.example/script'
  );
  await guard();
  assert.equal(urls.compare.length, 1);
  assert.equal(urls.provider.length, 1);
});

const GUARD = 'rollback-floor-guard.mjs';
for (const [name, from, to, input] of [
  [
    'the descendant check',
    'else if ((await isDescendant(ROLLBACK_SOURCE_FLOOR, sourceSha)) !== true)',
    'else if (false)',
    { isDescendant: async () => false },
  ],
  [
    'the strict true ancestry answer',
    '(await isDescendant(ROLLBACK_SOURCE_FLOOR, sourceSha)) !== true',
    '!(await isDescendant(ROLLBACK_SOURCE_FLOOR, sourceSha))',
    { isDescendant: async () => 'yes' },
  ],
  [
    'the signer check',
    'else if (!holdsSigner(await readVersion(versionId)))',
    'else if (false)',
    { readVersion: async () => UNSIGNED },
  ],
  [
    'the secret binding type',
    "binding?.type === 'secret_text'",
    'true',
    {
      readVersion: async () => ({
        resources: {
          bindings: [{ type: 'plain_text', name: ROLLBACK_SIGNER_SECRET }],
        },
      }),
    },
  ],
  [
    'the unknown source check',
    "if (typeof sourceSha !== 'string' || !SHA.test(sourceSha))",
    'if (false)',
    { sourceSha: undefined, isDescendant: async () => true },
  ],
  [
    'the unknown version check',
    "else if (typeof versionId !== 'string' || versionId === '')",
    'else if (false)',
    { versionId: '', readVersion: async () => SIGNED },
  ],
  [
    'the unreadable refusal',
    "reason = 'the pre-image could not be read';",
    'reason = undefined;',
    { readVersion: throwing('403') },
  ],
])
  test(`mutant without ${name} lets a refused pre-image roll back`, async () => {
    await assert.rejects(
      assertRollbackAllowed(allowedInput(input)),
      RollbackRefusedError
    );
    const m = await mutant(GUARD, from, to);
    assert.equal(
      await lets(m.assertRollbackAllowed(allowedInput(input))),
      true
    );
  });

test('mutant without the strict git ancestry answer lets "true" through', async () => {
  const m = await mutant(
    GUARD,
    '(await isAncestor(ancestor, descendant)) === true',
    'Boolean(await isAncestor(ancestor, descendant))'
  );
  const guard = m.rollbackFloorGuard({
    cf: { versionDetail: async () => SIGNED },
    worker: 'w',
    receipt: {
      steps: [{ step: 'source', live: LIVE }],
      rollbackVersion: VERSION,
    },
    isAncestor: () => 'true',
  });
  assert.equal(await lets(guard()), true);
});

test('mutant accepting every compare status lets a pre-floor serving SHA roll back', async () => {
  const m = await mutant(
    'wave1-rollback-guard.mjs',
    "['ahead', 'identical'].includes(",
    "['ahead', 'identical', 'behind', 'diverged'].includes("
  );
  const guard = m.wave1RollbackGuard(
    { GITHUB_REPOSITORY: 'fixture/repo', GITHUB_TOKEN: 'github-fixture' },
    {
      servingSha: LIVE,
      rollback: { versions: [{ version_id: VERSION, percentage: 100 }] },
    },
    versionOrCompare({ compare: [], provider: [] }, 'behind', SIGNED),
    'topology-fixture',
    'https://api.example/script'
  );
  assert.equal(await lets(guard()), true);
});
