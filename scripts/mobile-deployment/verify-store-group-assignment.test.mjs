import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignBetaGroup,
  distributeTestFlightBuild,
  selectBetaGroups,
} from './verify-store.mjs';

const internal = {
  id: 'internal-group-id',
  attributes: { name: 'Team', isInternalGroup: true },
};
const external = {
  id: 'external-group-id',
  attributes: { name: 'Testers', isInternalGroup: false },
};

function unprocessable() {
  const error = new Error(
    'Store API request failed (422, /v1/builds/build/relationships/betaGroups; ENTITY_UNPROCESSABLE)'
  );
  error.status = 422;
  return error;
}

// A fake App Store Connect: `refuse` maps a group id to the error its manual
// add returns; `attachAfter` attaches a refused group once that many
// membership reads have happened, as Apple does for an internal group that
// receives every build.
function store({ refuse = {}, attachAfter = {}, assigned = [] } = {}) {
  const state = { assigned: new Set(assigned), reads: 0, posts: [] };
  const apple = async (path, options = {}) => {
    if (path.includes('/apps/')) return { data: [internal, external] };
    if (path.startsWith('/v1/betaAppReviewSubmissions?')) {
      return { data: [{ attributes: { betaReviewState: 'APPROVED' } }] };
    }
    if (path === '/v1/builds/build?include=betaGroups') {
      state.reads += 1;
      for (const [id, after] of Object.entries(attachAfter)) {
        if (state.reads >= after) state.assigned.add(id);
      }
      return {
        data: {
          relationships: {
            betaGroups: {
              data: [...state.assigned].map((id) => ({
                id,
                type: 'betaGroups',
              })),
            },
          },
        },
      };
    }
    if (options.method === 'POST') {
      const [{ id }] = JSON.parse(options.body).data;
      state.posts.push(id);
      if (refuse[id]) throw refuse[id]();
      state.assigned.add(id);
      return null;
    }
    throw new Error(`Unexpected App Store Connect request: ${path}`);
  };
  return { apple, state };
}

const noSleep = { sleep: async () => {} };

test('a refused add is accepted once Apple shows the group already attached', async () => {
  const { apple, state } = store({
    refuse: { [internal.id]: unprocessable },
    attachAfter: { [internal.id]: 2 },
  });
  await assignBetaGroup(apple, 'build', internal, noSleep);
  assert.ok(state.assigned.has(internal.id));
  assert.equal(state.reads, 2);
});

test('a refusal that never resolves names the group kind and no group id', async () => {
  const { apple, state } = store({ refuse: { [external.id]: unprocessable } });
  await assert.rejects(
    assignBetaGroup(apple, 'build', external, { ...noSleep, attempts: 3 }),
    (error) => {
      assert.match(
        error.message,
        /^TestFlight External group assignment failed/u
      );
      assert.match(error.message, /ENTITY_UNPROCESSABLE/u);
      assert.doesNotMatch(error.message, /external-group-id|Testers/u);
      return true;
    }
  );
  assert.equal(state.reads, 3);
});

test('a non-422 failure is reported at once with its group kind', async () => {
  const { apple, state } = store({
    refuse: {
      [internal.id]: () =>
        Object.assign(new Error('Store API request failed (500)'), {
          status: 500,
        }),
    },
  });
  await assert.rejects(
    assignBetaGroup(apple, 'build', internal, noSleep),
    (error) => {
      assert.equal(
        error.message,
        'TestFlight Internal group assignment failed: Store API request failed (500)'
      );
      return true;
    }
  );
  assert.equal(state.reads, 0);
});

test('distribution continues to the external group after Apple attached the internal one', async () => {
  const { apple, state } = store({
    refuse: { [internal.id]: unprocessable },
    // First read is the pre-assignment snapshot; the second follows the refusal.
    attachAfter: { [internal.id]: 2 },
  });
  const selected = await distributeTestFlightBuild(apple, 'app', 'build', {
    enabled: 'true',
    groups: 'all',
    externalGroups: external.id,
  });
  assert.deepEqual(
    selected.map((group) => group.id),
    [internal.id, external.id]
  );
  assert.deepEqual(state.posts, [internal.id, external.id]);
  assert.deepEqual(state.assigned, new Set([internal.id, external.id]));
});

test('group selection failures never echo the configured group value', () => {
  const sentinel = 'sentinel-group-value';
  for (const [groups, externalGroups, pattern] of [
    [
      sentinel,
      '',
      /^Unknown TestFlight beta group \(TESTFLIGHT_BETA_GROUPS entry 1\)$/u,
    ],
    [
      '',
      `Testers,${sentinel}`,
      /^Unknown external TestFlight beta group \(TESTFLIGHT_EXTERNAL_BETA_GROUPS entry 2\)$/u,
    ],
  ]) {
    assert.throws(
      () =>
        selectBetaGroups([internal, external], 'true', groups, externalGroups),
      (error) => {
        assert.match(error.message, pattern);
        assert.doesNotMatch(error.message, new RegExp(sentinel, 'u'));
        return true;
      }
    );
  }
});

test('the distribution summary names group kinds, not group names or ids', async () => {
  const { apple } = store();
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    await distributeTestFlightBuild(apple, 'app', 'build', {
      enabled: 'true',
      groups: 'all',
      externalGroups: external.id,
    });
  } finally {
    console.log = log;
  }
  const summary = lines.find((line) =>
    line.startsWith('Verified TestFlight build')
  );
  assert.equal(
    summary,
    'Verified TestFlight build build in 2 beta group(s): Internal, External.'
  );
});
