import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertActiveVersionsPresent,
  assertLiveRollbackUnchanged,
  confirmMissingHistoricalVersions,
  readAllDeployments,
} from './wave1-native-production-guards.mjs';

test('R8: deployment history requires an explicit empty terminal page', async () => {
  const first = { id: 'a0000000-0000-0000-0000-000000000001' };
  const second = { id: 'a0000000-0000-0000-0000-000000000002' };
  const pages = [[first], [second], []];
  let reads = 0;
  const options = {
    script: 'fixture',
    fetchJson: async () => ({
      success: true,
      result: { deployments: pages[reads++] },
      result_info: { total_count: 2, total_pages: 2 },
    }),
  };
  assert.deepEqual(await readAllDeployments(options), [first, second]);
  assert.equal(reads, 3);
  reads = 0;
  await assert.rejects(readAllDeployments({ ...options, maxPages: 2 }));
  reads = 0;
  pages[2] = undefined;
  await assert.rejects(
    readAllDeployments(options),
    /Malformed version inventory/u
  );
});

test('R8: deployment history reads at most 10 pages', async () => {
  const pagesOf = (nonEmpty) => {
    const state = { reads: 0 };
    state.options = {
      script: 'fixture',
      fetchJson: async () => {
        state.reads += 1;
        const deployments =
          state.reads <= nonEmpty
            ? [
                {
                  id: `a0000000-0000-0000-0000-${String(state.reads).padStart(12, '0')}`,
                },
              ]
            : [];
        return { success: true, result: { deployments }, result_info: {} };
      },
    };
    return state;
  };
  const fits = pagesOf(9);
  assert.equal((await readAllDeployments(fits.options)).length, 9);
  assert.equal(fits.reads, 10);
  const exceeds = pagesOf(10);
  await assert.rejects(
    readAllDeployments(exceeds.options),
    /exceeds bounded reconciliation/u
  );
  assert.equal(exceeds.reads, 10);
});

test('R8: deployment history accepts more than 101 deployments', async () => {
  const total = 250;
  const all = Array.from({ length: total }, (_, index) => ({
    id: `a0000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`,
  }));
  const pages = [all.slice(0, 100), all.slice(100, 200), all.slice(200), []];
  let reads = 0;
  const options = {
    script: 'fixture',
    fetchJson: async () => ({
      success: true,
      result: { deployments: pages[reads++] },
      result_info: {},
    }),
  };
  assert.equal((await readAllDeployments(options)).length, total);
  assert.equal(reads, 4);
});

test('R8: confirmed historical absence cannot excuse a missing rollback or active version', async () => {
  const active = 'a0000000-0000-0000-0000-000000000001';
  const historical = 'a0000000-0000-0000-0000-000000000002';
  const deployments = [active, historical].map((version_id) => ({
    versions: [{ version_id, percentage: 100 }],
  }));
  const fixture = { deployments, versionItems: [{ id: active }] };
  const confirmedMissingHistoricalIds = await confirmMissingHistoricalVersions({
    ...fixture,
    isVersionMissing: async (id) => id === historical,
  });
  assertActiveVersionsPresent({ ...fixture, confirmedMissingHistoricalIds });
  await assert.rejects(
    confirmMissingHistoricalVersions({
      ...fixture,
      isVersionMissing: async () => false,
    }),
    /Incomplete version inventory/u
  );
  assert.throws(
    () =>
      assertActiveVersionsPresent({
        ...fixture,
        confirmedMissingHistoricalIds,
        rollback: deployments[1],
      }),
    /rollback deployment/u
  );
  assert.throws(
    () =>
      assertActiveVersionsPresent({
        ...fixture,
        versionItems: [],
        confirmedMissingHistoricalIds: new Set([active]),
      }),
    /active deployment/u
  );
});

test('R8: live rollback compares UUID case without ignoring its split', async () => {
  const id = 'ab000000-0000-0000-0000-000000000001';
  const live = { id, versions: [{ version_id: id, percentage: 100 }] };
  const options = {
    script: 'fixture',
    fetchJson: async () => ({ success: true, result: { deployments: [live] } }),
    expected: {
      id: id.toUpperCase(),
      versions: [{ version_id: id.toUpperCase(), percentage: 100 }],
    },
  };
  await assertLiveRollbackUnchanged(options);
  options.expected.versions[0].percentage = 99;
  await assert.rejects(
    assertLiveRollbackUnchanged(options),
    /version split changed/u
  );
});
