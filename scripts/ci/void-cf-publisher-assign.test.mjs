import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assign,
  awaitServedBuild,
  servedBaseline,
  settledServing,
} from './void-cf-publisher.mjs';

// Traffic assignment settling and served-build identity cases.
const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';

function listing(id) {
  return JSON.stringify({
    deployments: [{ versions: [{ version_id: id, percentage: 100 }] }],
  });
}

function sequenceCf(reads) {
  const calls = [];
  const exec = (bin, args) => {
    const cli = args.join(' ');
    calls.push(cli);
    if (cli.startsWith('workers deployments list'))
      return listing(reads.length > 1 ? reads.shift() : reads[0]);
    if (cli.startsWith('workers deployments create')) return '{}';
    throw new Error(`unexpected cf ${cli}`);
  };
  return { calls, exec, env: {}, sleep: () => {} };
}

test('a stale deployment read cannot satisfy expect-current', () => {
  // The first read is a stale snapshot; the settled answer is V2.
  const deps = sequenceCf([V1, V2, V2, V2]);
  assert.throws(
    () => assign({ worker: 'app', version: V2, expectCurrent: V1 }, deps),
    /serving version moved since capture/
  );
  assert.ok(
    !deps.calls.some((call) => call.startsWith('workers deployments create'))
  );
});

test('assign waits until reads settle on the new version', () => {
  const deps = sequenceCf([V1, V1, V1, V1, V2, V2, V2]);
  assert.deepEqual(
    assign({ worker: 'app', version: V2, expectCurrent: V1 }, deps),
    {
      worker: 'app',
      previousVersionId: V1,
      versionId: V2,
    }
  );
  assert.throws(
    () =>
      settledServing(
        'app',
        { ...sequenceCf([V1]), attempts: 4 },
        { target: V2 }
      ),
    /did not settle on/
  );
});

test('assign proves the public build identity before and after', () => {
  const served = ['old-sha', 'old-sha', 'new-sha', 'new-sha', 'new-sha'];
  const deps = {
    ...sequenceCf([V1, V1, V1, V2, V2, V2]),
    fetchBuild: () => (served.length > 1 ? served.shift() : served[0]),
  };
  assert.deepEqual(
    assign(
      {
        worker: 'app',
        version: V2,
        expectCurrent: V1,
        buildInfoUrl: 'https://app/build',
        expectBuild: 'new-sha',
      },
      deps
    ),
    {
      worker: 'app',
      previousVersionId: V1,
      versionId: V2,
      servedBefore: 'old-sha',
      servedAfter: 'new-sha',
    }
  );
  assert.throws(
    () =>
      awaitServedBuild('https://app/build', 'new-sha', {
        fetchBuild: () => 'old-sha',
        sleep: () => {},
      }),
    /did not serve new-sha/
  );
});

test('a newly mounted path starts from an explicit absent baseline', () => {
  const missing = () => {
    throw Object.assign(new Error('HTTP 404'), { status: 404 });
  };
  assert.equal(
    servedBaseline(
      'https://app/new',
      { expectAbsent: true },
      { fetchBuild: missing }
    ),
    'absent'
  );
  assert.throws(
    () => servedBaseline('https://app/new', {}, { fetchBuild: missing }),
    /HTTP 404/
  );
  assert.throws(
    () =>
      servedBaseline(
        'https://app/new',
        { expectAbsent: true },
        { fetchBuild: () => 'old-sha' }
      ),
    /already serves old-sha/
  );
  const unavailable = () => {
    throw Object.assign(new Error('HTTP 503'), { status: 503 });
  };
  assert.throws(
    () =>
      servedBaseline(
        'https://app/new',
        { expectAbsent: true },
        { fetchBuild: unavailable }
      ),
    /HTTP 503/
  );
  const served = ['new-sha', 'new-sha', 'new-sha'];
  let first = true;
  const deps = {
    ...sequenceCf([V1, V1, V1, V2, V2, V2]),
    fetchBuild: () => {
      if (first) {
        first = false;
        return missing();
      }
      return served[0];
    },
  };
  assert.deepEqual(
    assign(
      {
        worker: 'app',
        version: V2,
        expectCurrent: V1,
        buildInfoUrl: 'https://app/new',
        expectBuild: 'new-sha',
        expectBeforeAbsent: true,
      },
      deps
    ),
    {
      worker: 'app',
      previousVersionId: V1,
      versionId: V2,
      servedBefore: 'absent',
      servedAfter: 'new-sha',
    }
  );
});
