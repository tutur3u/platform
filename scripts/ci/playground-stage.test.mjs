import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import { satelliteConfig } from './satellite-workers-production.mjs';
import { publish } from './serving-workers.mjs';
import {
  harness,
  stamped,
  stampOf,
  SHA,
  CANDIDATE,
  OTHER,
} from './serving-workers.fixture.mjs';

const baseline = 'd8c37282-a5a8-43e6-92d0-cef6437b3aad';
const live = '0f854683b88886721b57e4c4b3f9d485e091e412';
const gateway = 'tuturuuu-gateway="' + OTHER + '"';
const dual = gateway + ', tuturuuu-playground="' + CANDIDATE + '"';
const origin = 'https://tuturuuu.com/playground';
const config = satelliteConfig('playground', { mountedBases: ['/playground'] });
const staff = 'session=synthetic-staff';
const nonstaff = 'session=synthetic-outside';

function fixture(t, fault = '', changes = {}) {
  const { state, options, out } = harness({
    output: { worker: config.worker },
  });
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const serving = [{ version_id: baseline, percentage: 100 }];
  state.deployment.versions = serving;
  const env = {
    ...options.env,
    PLAYGROUND_GATEWAY_VERSION: OTHER,
    PLAYGROUND_BASELINE_VERSION: baseline,
    PLAYGROUND_SOURCE_SHA: SHA,
    PLAYGROUND_QA_STAFF_COOKIE: staff,
    PLAYGROUND_QA_NONSTAFF_COOKIE: nonstaff,
    ...changes,
  };
  const calls = [];
  let uploads = 0;
  let now = 0;
  const children = [];
  const fetchImpl = async (url, init = {}) => {
    const assigned = state.deployment.versions[0].version_id === CANDIDATE;
    const staged = state.deployment.versions.length === 2;
    const header = init.headers?.['Cloudflare-Workers-Version-Overrides'];
    const cookie = init.headers?.Cookie;
    if (!url.startsWith(origin)) {
      assert.ok(!cookie && !header);
      if (url.includes('/versions'))
        return Response.json({
          success: true,
          result: {
            annotations: { 'workers/message': 'playground ' + live },
            // The serving version binds the signer, so the GH-446 guard
            // lets the post-assign rollback restore it.
            resources: {
              bindings: [
                { type: 'secret_text', name: 'APP_COORDINATION_TOKEN_SIGNER' },
              ],
            },
          },
        });
      return options.fetchImpl(url, init);
    }
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal);
    calls.push({ header, cookie, staged, assigned, url });
    if (!header)
      return new Response('unmounted', {
        status:
          (fault === 'normal' && staged) || (fault === 'drift' && assigned)
            ? 401
            : 404,
      });
    const candidate = header === dual || assigned;
    const stamp = stampOf('playground', candidate ? CANDIDATE : baseline);
    if (url === origin + '/api/build-info') {
      const commit = candidate ? SHA : live;
      return stamped(
        JSON.stringify({
          appName: fault === 'app' ? 'web' : 'playground',
          commitHash:
            (!candidate && fault === 'baseline') ||
            (staged && fault === 'commit')
              ? null
              : commit,
          commit,
          platform: 'cloudflare',
        }),
        (assigned && fault === 'post') || (staged && fault === 'stamp')
          ? null
          : stamp,
        { status: staged && fault === 'status' ? 503 : 200 }
      );
    }
    assert.equal(url, origin);
    if (cookie && fault === 'deadline') now += 160000;
    if (cookie && fault === 'transport') throw new Error(cookie);
    const status =
      cookie === staff
        ? fault === 'staff'
          ? 403
          : 200
        : cookie === nonstaff
          ? fault === 'nonstaff'
            ? 401
            : 403
          : fault === 'anon'
            ? 200
            : 401;
    return stamped(
      status === 200 ? '<html>Playground</html>' : '',
      fault === 'qa-stamp' && cookie ? null : stamp,
      {
        status,
        headers: {
          'cache-control': fault === 'cache' ? 'public' : 'private, no-store',
          'x-robots-tag': fault === 'robots' ? 'index' : 'noindex, nofollow',
          'content-type': 'text/html',
        },
      }
    );
  };
  const inspect = () => children.push(JSON.stringify(env));
  const run = () =>
    publish('playground', SHA, out, {
      ...options,
      now: () => now,
      env,
      config,
      fetchImpl,
      guardPublisherWrites: true,
      requireMatchingOrigin: true,
      checkAdmission: inspect,
      checkRecovery: inspect,
      uploadGate: async () => {
        inspect();
        uploads++;
        return { versionId: CANDIDATE, previousVersionId: baseline };
      },
    });
  return { run, calls, state, children, serving, uploads: () => uploads };
}

test('gateway-only preimage and postcheck bracket dual stamped QA inside the stage', async (t) => {
  const f = fixture(t);
  const receipt = await f.run();
  assert.equal(receipt.outcome, 'published');
  assert.deepEqual(
    f.state.writes.map((v) => v.map((x) => x.percentage)),
    [[100, 0], [100], [100]]
  );
  assert.ok(
    f.calls.some((c) => c.header === gateway && !c.staged && !c.assigned)
  );
  assert.ok(f.calls.some((c) => c.header === gateway && c.assigned));
  assert.deepEqual(
    f.calls.filter((c) => c.cookie).map((c) => c.cookie),
    [nonstaff, staff]
  );
  for (const c of f.calls) {
    if (c.header) assert.equal(c.header, c.staged ? dual : gateway);
    if (c.cookie) assert.ok(c.staged && c.url === origin);
  }
  assert.ok(f.children.length > 0);
  assert.doesNotMatch(
    JSON.stringify([receipt, f.children]),
    /synthetic-|PLAYGROUND_QA_/
  );
});

for (const [key, value] of Object.entries({
  PLAYGROUND_GATEWAY_VERSION: 'invalid',
  PLAYGROUND_BASELINE_VERSION: OTHER,
  PLAYGROUND_SOURCE_SHA: live,
  PLAYGROUND_QA_STAFF_COOKIE: '',
  PLAYGROUND_QA_NONSTAFF_COOKIE: staff,
})) {
  test('refuse before upload for invalid ' + key, async (t) => {
    const f = fixture(t, '', { [key]: value });
    await assert.rejects(f.run(), /Playground/);
    assert.equal(f.uploads(), 0);
    assert.deepEqual(f.state.writes, []);
  });
}

const beforeIdentityFault = (fault) => ['baseline', 'app'].includes(fault);
for (const fault of [
  'baseline',
  'app',
  'stamp',
  'commit',
  'status',
  'anon',
  'robots',
  'cache',
  'nonstaff',
  'staff',
  'qa-stamp',
  'normal',
  'transport',
  'deadline',
  'post',
  'drift',
]) {
  test('fail closed for ' + fault, async (t) => {
    const f = fixture(t, fault);
    await assert.rejects(f.run(), (error) => {
      assert.doesNotMatch(error.message, /synthetic-/);
      if (beforeIdentityFault(fault))
        assert.match(error.message, /Playground build identity mismatch/);
      return true;
    });
    const before = beforeIdentityFault(fault);
    assert.equal(f.uploads(), before ? 0 : 1);
    assert.equal(
      f.state.writes.length,
      before ? 0 : ['post', 'drift'].includes(fault) ? 4 : 2
    );
    assert.deepEqual(f.state.deployment.versions, f.serving);
  });
}
