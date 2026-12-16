// The live-mount gate (liveMountHeld): plan publishes a gated serving app
// only while its public build-info answers as that app, and publish has no
// baseline override that could stand in for an unreadable live build.
import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, LIVE, noSleep, SHA } from './serving-workers.fixture.mjs';
import { liveMountHeld } from './serving-workers-apps.mjs';
import { plan, publish, SERVING_WORKERS } from './serving-workers.mjs';

const HELD = 'held: research waits for the live /research mount';
const BUILD_INFO = 'https://tuturuuu.com/research/api/build-info';
const answer = (body, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });

/** A research-only plan against one build-info answer, with its log. */
async function planResearch(respond) {
  const logs = [];
  const probes = [];
  const stale = await plan(SHA, {
    only: 'research',
    fetchImpl: async (url, init) => {
      probes.push(url);
      return respond(url, init);
    },
    sleep: noSleep,
    log: (line) => logs.push(line),
  });
  assert.ok(probes.length > 0 && probes.every((url) => url === BUILD_INFO));
  return { stale, logs };
}

async function assertHeld(respond) {
  const { stale, logs } = await planResearch(respond);
  assert.deepEqual(stale, []);
  assert.deepEqual(logs, [HELD]);
}

test('research is a serving Worker gated on its live /research mount', () => {
  const config = SERVING_WORKERS.research;
  assert.equal(config.worker, 'tuturuuu-research');
  assert.equal(config.liveMountGate, '/research');
  assert.deepEqual(config.origins, ['https://tuturuuu.com/research']);
  assert.equal(config.artifact(SHA), `research-worker-${SHA}`);
  assert.equal(config.archive, 'research-native-artifact.tar.gz');
  assert.equal(config.restore.script, 'scripts/ci/research-native-artifact.py');
  assert.deepEqual(config.restore.env(SHA), { RESEARCH_SOURCE_SHA: SHA });
});

test('a build-info naming another app holds research', async () => {
  await assertHeld(() => answer({ appName: 'web', commitHash: LIVE }));
});

test('a build-info without an appName holds research', async () => {
  await assertHeld(() => answer({ commitHash: LIVE }));
});

test('a build-info without a 40-hex commit holds research', async () => {
  await assertHeld(() =>
    answer({ appName: 'research', commitHash: LIVE.slice(1) })
  );
});

test('a build-info commit that is not a string holds research', async () => {
  await assertHeld(() => answer({ appName: 'research', commitHash: [LIVE] }));
});

test('a non-200 build-info holds research', async () => {
  await assertHeld(() =>
    answer({ appName: 'research', commitHash: LIVE }, 404)
  );
});

test('a build-info fetch that throws holds research', async () => {
  await assertHeld(() => {
    throw new TypeError('fetch failed');
  });
});

test('a build-info fetch that times out holds research', async () => {
  await assertHeld(() => {
    throw new DOMException('The operation timed out.', 'TimeoutError');
  });
});

test('a build-info body that is not JSON holds research', async () => {
  await assertHeld(() => answer('<html>Not Found</html>'));
});

test('a JSON null build-info holds research', async () => {
  await assertHeld(() => answer('null'));
});

test('the live research build-info admits research to the plan', async () => {
  const stale = await planResearch(() =>
    answer({ appName: 'research', commitHash: LIVE })
  );
  assert.deepEqual(stale, { stale: ['research'], logs: [] });
  const legacyField = await planResearch(() =>
    answer({ appName: 'research', commit: LIVE })
  );
  assert.deepEqual(legacyField, { stale: ['research'], logs: [] });
  const current = await planResearch(() =>
    answer({ appName: 'research', commitHash: SHA })
  );
  assert.deepEqual(current, { stale: [], logs: [] });
});

test('apps without a liveMountGate are never held by it', () => {
  for (const [app, config] of Object.entries(SERVING_WORKERS)) {
    if (config.liveMountGate) continue;
    assert.equal(liveMountHeld(app, null), undefined, app);
  }
  assert.deepEqual(
    Object.entries(SERVING_WORKERS)
      .filter(([, config]) => config.liveMountGate)
      .map(([app]) => app),
    ['research']
  );
});

/**
 * The publish harness with research's live build-info answering `liveInfo`;
 * Cloudflare deployment writes and publisher runs are recorded.
 */
function researchPublish(liveInfo) {
  const setup = harness();
  const fetchImpl = setup.options.fetchImpl;
  const exec = setup.options.exec;
  setup.runs = 0;
  setup.options.fetchImpl = async (url, init = {}) =>
    url === BUILD_INFO ? liveInfo() : fetchImpl(url, init);
  setup.options.exec = (command, args, execOptions) => {
    setup.runs += 1;
    return exec(command, args, execOptions);
  };
  return {
    setup,
    run: () =>
      publish('research', SHA, setup.out, {
        ...setup.options,
        config: SERVING_WORKERS.research,
      }),
  };
}

async function assertPublishHeld(liveInfo) {
  const { setup, run } = researchPublish(liveInfo);
  await assert.rejects(run(), new RegExp(`^Error: ${HELD}$`));
  assert.deepEqual(setup.state.writes, []);
  assert.equal(setup.runs, 0);
}

test('research has no baseline override that could stand in for its live build', () => {
  const config = SERVING_WORKERS.research;
  for (const key of [
    'unreadableLiveBaseline',
    'handUploadedBaseline',
    'expectedProbes',
  ])
    assert.equal(Object.hasOwn(config, key), false, key);
});

test('publish refuses research while its mount answers another app', async () => {
  await assertPublishHeld(() => answer({ appName: 'web', commitHash: LIVE }));
});

test('publish refuses research on a non-200 build-info, even as JSON', async () => {
  await assertPublishHeld(() =>
    answer({ appName: 'research', commitHash: LIVE }, 503)
  );
});

test('publish refuses research on an unreadable build-info', async () => {
  await assertPublishHeld(() => answer('<html>Not Found</html>', 404));
});

test('publish passes the gate once the mount answers as research', async () => {
  const { setup, run } = researchPublish(() =>
    answer({ appName: 'research', commitHash: SHA })
  );
  const receipt = await run();
  assert.equal(receipt.outcome, 'current');
  assert.equal(
    receipt.steps.find((step) => step.step === 'source')?.action,
    'skip'
  );
  assert.deepEqual(setup.state.writes, []);
});
