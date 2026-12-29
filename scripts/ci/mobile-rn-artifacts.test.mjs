import assert from 'node:assert/strict';
import test from 'node:test';
import { removeAppFiles } from './mobile-rn-artifacts.mjs';

const runId = '77';
const artifact = (id, name, overrides = {}) => ({
  id,
  name,
  expired: false,
  workflow_run: { id: 77 },
  ...overrides,
});

/** GitHub's artifact API for one run; `options` make it misbehave. */
function github(stored, { ignoreDelete = false, stale = 0, fail = 0 } = {}) {
  const calls = [];
  let artifacts = [...stored];
  const shown = [...stored];
  const request = async (method, path) => {
    calls.push(
      `${method} ${path.replace('/repos/tutur3u/platform/actions/', '')}`
    );
    if (fail-- > 0) return { status: 502, body: null };
    if (path.includes('/runs/77/artifacts')) {
      const list = stale-- > 0 ? shown : artifacts;
      return { status: 200, body: { artifacts: list } };
    }
    const id = Number(path.split('/').at(-1));
    const found = artifacts.find((item) => item.id === id);
    if (method === 'GET')
      return found ? { status: 200, body: found } : { status: 404, body: null };
    if (!found) return { status: 404, body: null };
    if (!ignoreDelete) artifacts = artifacts.filter((item) => item.id !== id);
    return { status: 204, body: null };
  };
  const run = (extra = {}) =>
    removeAppFiles({ runId, request, pause: async () => {}, ...extra });
  return {
    calls,
    request,
    run,
    names: () => artifacts.map((item) => item.name),
  };
}

test('app files are deleted by ID and the receipt stays', async () => {
  const api = github([
    artifact(1, 'rn-unsigned-ios'),
    artifact(2, 'rn-receipt-ios-1'),
  ]);
  assert.deepEqual(await api.run({ compiledId: '1' }), { deleted: [1] });
  assert.deepEqual(api.names(), ['rn-receipt-ios-1']);
  assert.deepEqual(
    api.calls.filter((call) => call.startsWith('DELETE')),
    ['DELETE artifacts/1']
  );
});

test('a run that stopped early has nothing to delete and still passes', async () => {
  assert.deepEqual(await github([]).run(), { deleted: [] });
  // A rerun finds the file of the first attempt already gone.
  assert.deepEqual(await github([]).run({ compiledId: '1' }), { deleted: [] });
});

test('a file that stays listed turns the job red after bounded attempts', async () => {
  const api = github([artifact(1, 'rn-unsigned-android')], {
    ignoreDelete: true,
  });
  await assert.rejects(
    api.run(),
    /Still listed on GitHub: rn-unsigned-android/
  );
  assert.equal(
    api.calls.filter((call) => call.startsWith('DELETE')).length,
    12
  );
});

test('an unknown file is not deleted but turns the job red', async () => {
  for (const other of [
    artifact(3, 'rn-signed-ios'),
    artifact(4, 'rn-unsigned-ios', { workflow_run: { id: 78 } }),
  ]) {
    const api = github([other]);
    await assert.rejects(api.run(), /Still listed/);
    assert(!api.calls.some((call) => call.startsWith('DELETE')));
  }
});

test('stale lists and short outages are retried, never taken as proof', async () => {
  const late = github([artifact(1, 'rn-unsigned-ios')], { stale: 3, fail: 2 });
  await late.run();
  assert.deepEqual(late.names(), []);
  await assert.rejects(github([], { fail: 1000 }).run(), /did not list/);

  // The list misses a file that the compile job reported.
  let deleted = false;
  await removeAppFiles({
    runId,
    compiledId: '1',
    pause: async () => {},
    request: async (method, path) => {
      if (path.includes('/runs/'))
        return { status: 200, body: { artifacts: [] } };
      if (method === 'DELETE') deleted = true;
      return deleted && method === 'GET'
        ? { status: 404, body: null }
        : {
            status: method === 'GET' ? 200 : 204,
            body: artifact(1, 'rn-unsigned-ios'),
          };
    },
  });
  assert(deleted);
});

test('one empty list is not proof that nothing is left', async () => {
  const api = github([artifact(1, 'rn-unsigned-ios')]);
  let first = true;
  const request = async (method, path) => {
    if (first) {
      first = false;
      return { status: 200, body: { artifacts: [] } };
    }
    return api.request(method, path);
  };
  assert.deepEqual(await api.run({ request }), { deleted: [1] });
});

test('only plain numbers reach the API path', async () => {
  const api = github([]);
  await assert.rejects(api.run({ runId: '' }), /run ID/);
  await assert.rejects(
    api.run({ compiledId: '1/../2' }),
    /Invalid artifact ID/
  );
  assert.equal(api.calls.length, 0);
});
