// The release preflight tells the secret-write walk which app it publishes, so
// Finance's instruments switch passes for Finance and stops any other app.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ROLLBACK_SIGNER_SECRET } from './rollback-floor-guard.mjs';
import { oldId, setup } from './wave1-native-production-test-helper.mjs';

const releaseId = '33333333-3333-4333-8333-333333333333';
const secret = (name) => ({ name, type: 'secret_text' });

/** A release and the serving version that setting the switch made from it. */
function versions() {
  const version = (id, number, annotations, bindings) => ({
    id,
    number,
    annotations,
    metadata: { source: 'api' },
    resources: {
      bindings: [secret(ROLLBACK_SIGNER_SECRET), ...bindings],
      script: { etag: 'etag-release', handlers: ['fetch'] },
      script_runtime: { compatibility_date: '2026-10-12' },
    },
  });
  return [
    version(oldId, 2, { 'workers/triggered_by': 'secret' }, [
      secret('ENABLE_FINANCE_INSTRUMENTS'),
    ]),
    version(
      releaseId,
      1,
      {
        'workers/message': 'e'.repeat(40),
        'workers/tag': 'd'.repeat(64),
        'workers/triggered_by': 'version_upload',
      },
      []
    ),
  ];
}

async function walkLog(t, app) {
  const p = setup(t, { app });
  const hosted = versions();
  let reads = 0;
  const fetcher = async (url, options) => {
    if (url.includes('/versions?per_page=100')) {
      const items = /[?&]page=/u.test(url)
        ? []
        : hosted.map(({ id, number }) => ({ id, number }));
      return Response.json({ success: true, result: { items } });
    }
    const version = hosted.find(({ id }) => url.endsWith(`/versions/${id}`));
    if (!version) return p.fetcher(url, options);
    reads += 1;
    return Response.json({ success: true, result: version });
  };
  const logged = t.mock.method(console, 'error', () => {});
  // No accepted receipt exists here, so the preflight stops after the walk.
  await assert.rejects(
    p.run({ fetcher }),
    /Serving version has no source SHA and no accepted receipt names it/u
  );
  assert.equal(p.state.writes, 0);
  assert.equal(reads, hosted.length);
  return logged.mock.calls
    .map(({ arguments: [line] }) => String(line))
    .filter((line) => line.startsWith('Secret-write baseline not admitted'));
}

test('the Finance release admits its own switch', async (t) => {
  assert.deepEqual(await walkLog(t, 'finance'), []);
});

test('the Mail release refuses the same switch', async (t) => {
  assert.deepEqual(await walkLog(t, 'mail'), [
    'Secret-write baseline not admitted: secret-baseline-secret-name',
  ]);
});
