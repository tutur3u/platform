import assert from 'node:assert/strict';
import test from 'node:test';
import {
  find,
  history,
  id,
  secretText,
  UPLOAD,
  version,
} from './pinned-secret-lineage.fixture.mjs';
import { PINNED_LINEAGES } from './pinned-secret-lineage.mjs';
import {
  ACK_DEPLOYMENT_ID,
  ACK_EXPIRY_MS,
  ACK_VERSION_ID,
  GATE_READ_USER_AGENT,
} from './satellite-upload-gate-drive-ack.mjs';
import { acknowledgeServingScriptApi } from './satellite-upload-gate-secret-ack.mjs';
import {
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';
import { satelliteConfig } from './satellite-workers-production.mjs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';

const account = 'a'.repeat(32);
const base = `https://api.cloudflare.com/client/v4/accounts/${account}`;
const before = Date.parse('2026-12-24T12:00:00Z');
const workers = Object.keys(PINNED_LINEAGES);

/** The recorded state of `worker`, as the provider answers it. */
function state(worker) {
  const { deploymentId, versionId, uploadId } = PINNED_LINEAGES[worker];
  return {
    worker,
    service: {
      id: worker,
      default_environment: {
        environment: 'production',
        script: { id: worker, last_deployed_from: 'api' },
      },
    },
    deployments: [
      {
        id: deploymentId,
        versions: [{ version_id: versionId, percentage: 100 }],
      },
      { id: id(1), versions: [{ version_id: uploadId, percentage: 100 }] },
    ],
    versions: history(PINNED_LINEAGES[worker]),
  };
}

function provider(fixture) {
  const reads = [];
  const read = async (target) => {
    const url = new URL(target);
    const script = `/client/v4/accounts/${account}/workers/scripts/${fixture.worker}`;
    const route = url.pathname.slice(script.length);
    reads.push(route);
    if (!url.pathname.startsWith(script)) throw new Error('unexpected read');
    if (fixture.failRead === route) return { success: false };
    if (route === '/deployments')
      return { success: true, result: { deployments: fixture.deployments } };
    if (route === '/versions')
      return {
        success: true,
        result: {
          items: url.searchParams.has('page')
            ? []
            : fixture.versions.map(({ id: versionId, number }) => ({
                id: versionId,
                number,
              })),
        },
      };
    const found = fixture.versions.find(
      ({ id: versionId }) => route === `/versions/${versionId}`
    );
    if (!found) throw new Error('unexpected read');
    return { success: true, result: structuredClone(found) };
  };
  return { read, reads };
}

async function inspect(fixture, options = {}) {
  const { read, reads } = provider(fixture);
  const lines = [];
  const payload = Buffer.from(
    JSON.stringify({ success: true, errors: [], result: fixture.service })
  );
  const outcome = await acknowledgeServingScriptApi({
    payload,
    base,
    worker: fixture.worker,
    read,
    now: () => before,
    log: (line) => lines.push(line),
    summaryPath: '',
    ...options,
  });
  return { outcome, payload, reads, lines };
}

async function refused(fixture, reason, options) {
  const { outcome, payload, reads, lines } = await inspect(fixture, options);
  assert.equal(outcome.acknowledged, false);
  assert.equal(outcome.payload, payload, 'same bytes');
  assert.match(lines[0], new RegExp(`no matching acknowledgement.*${reason}`));
  return reads;
}

test('each pinned secret write is acknowledged, deleting only the flag', async () => {
  assert.deepEqual(workers, ['tuturuuu-infrastructure', 'tuturuuu-workspace']);
  for (const worker of workers) {
    const fixture = state(worker);
    const { outcome, lines } = await inspect(fixture);
    assert.equal(outcome.acknowledged, true, worker);
    delete fixture.service.default_environment.script.last_deployed_from;
    assert.deepEqual(JSON.parse(outcome.payload.toString('utf8')), {
      success: true,
      errors: [],
      result: fixture.service,
    });
    assert.match(lines[0], new RegExp(`for ${worker}: .*secret write`));
  }
});

test('the records name the Workers as their publishers do', () => {
  assert.deepEqual(workers, [
    SERVING_WORKERS.admin.worker,
    satelliteConfig('workspace').worker,
  ]);
});

test('another Worker is never read or changed, even in a pinned state', async () => {
  for (const name of ['tuturuuu-finance', 'tuturuuu-workspace2', 'toString']) {
    const fixture = { ...state(workers[0]), worker: name };
    const { outcome, payload, reads, lines } = await inspect(fixture);
    assert.equal(outcome.payload, payload, name);
    assert.deepEqual([reads, lines], [[], []], name);
  }
  // One Worker's pin proves nothing for the other, nor does Drive's.
  const swapped = { ...state(workers[0]), worker: workers[1] };
  await refused(swapped, 'active deployment');
  const drive = state(workers[0]);
  drive.deployments[0] = {
    id: ACK_DEPLOYMENT_ID,
    versions: [{ version_id: ACK_VERSION_ID, percentage: 100 }],
  };
  await refused(drive, 'active deployment');
});

test('the pinned deployment must serve the pinned version alone', async () => {
  const edits = {
    'another deployment': (fixture) => {
      fixture.deployments[0].id = id(2);
    },
    'the pinned deployment is not the active one': (fixture) => {
      fixture.deployments.reverse();
    },
    'another version': (fixture) => {
      fixture.deployments[0].versions[0].version_id = id(15);
    },
    'half the traffic': (fixture) => {
      fixture.deployments[0].versions[0].percentage = 50;
    },
    'a second version': (fixture) => {
      fixture.deployments[0].versions.push({
        version_id: id(15),
        percentage: 0,
      });
    },
    'no deployments': (fixture) => {
      fixture.deployments = undefined;
    },
  };
  for (const worker of workers)
    for (const edit of Object.values(edits)) {
      const fixture = state(worker);
      edit(fixture);
      assert.deepEqual(await refused(fixture, 'active deployment'), [
        '/deployments',
      ]);
    }
});

test('a newer or unnumbered version is refused', async () => {
  for (const place of ['unshift', 'push']) {
    // The list is not trusted to be in order.
    const newer = state(workers[0]);
    newer.versions[place](version(17, id(17), UPLOAD, []));
    await refused(newer, 'newer version');
    const unnumbered = state(workers[0]);
    unnumbered.versions[place](version(undefined, id(17), UPLOAD, []));
    await refused(unnumbered, 'newer version');
  }
});

test('a history that is not the recorded one is refused', async () => {
  for (const worker of workers) {
    const { versionId, copyId, originalId } = PINNED_LINEAGES[worker];
    const edits = {
      'pinned-copy-script': ({ versions }) => {
        for (const changed of [versionId, id(15), copyId])
          find(versions, changed).resources.script.etag = 'e2';
      },
      'secret-baseline-trigger': ({ versions }) => {
        find(versions, versionId).annotations = UPLOAD;
      },
      'secret-baseline-release': ({ versions }) => {
        find(versions, id(15)).annotations = UPLOAD;
      },
      'secret-baseline-secret-name': ({ versions }) => {
        find(versions, versionId).resources.bindings.push(
          secretText('OTHER_SECRET')
        );
      },
      'secret-baseline-contiguous': ({ versions }) => {
        versions.splice(1, 1);
      },
      'pinned-copy-bindings': ({ versions }) => {
        find(versions, originalId).resources.bindings.pop();
      },
    };
    for (const [reason, edit] of Object.entries(edits)) {
      const fixture = state(worker);
      edit(fixture);
      await refused(fixture, reason);
    }
  }
});

test('a recorded pair of code marks is the only one accepted', async () => {
  const worker = 'tuturuuu-workspace';
  const { codeMarks, ...lineage } = PINNED_LINEAGES[worker];
  const { copy, original } = codeMarks;
  for (const marks of [
    undefined,
    { copy, original: copy },
    { copy: original, original },
    { copy: original, original: copy },
    { copy: 'e2', original },
    { copy, original: 'e2' },
  ]) {
    const fixture = state(worker);
    fixture.versions = history({ ...lineage, codeMarks: marks });
    await refused(fixture, 'pinned-copy-script');
  }
});

test('the hard expiry, a second claim and a failed read refuse', async () => {
  const [worker] = workers;
  assert.equal(ACK_EXPIRY_MS, Date.parse('2026-12-31T00:00:00Z'));
  const expired = await refused(state(worker), 'expired', {
    now: () => ACK_EXPIRY_MS,
  });
  assert.deepEqual(expired, []);
  const last = await inspect(state(worker), { now: () => ACK_EXPIRY_MS - 1 });
  assert.equal(last.outcome.acknowledged, true);
  const again = await refused(state(worker), 'already acknowledged', {
    allowRewrite: false,
  });
  assert.deepEqual(again, []);
  const { versionId, copyId, originalId, uploadId } = PINNED_LINEAGES[worker];
  for (const [failRead, reason] of [
    ['/deployments', 'history read'],
    ['/versions', 'history read'],
    ...[versionId, copyId, originalId, uploadId].map((name) => [
      `/versions/${name}`,
      '(?:secret-baseline-read|pinned-lineage-refused)',
    ]),
  ])
    await refused({ ...state(worker), failRead }, reason);
});

test('the gate acknowledges one services read for each pinned Worker', async () => {
  for (const worker of workers) {
    const fixture = state(worker);
    const { read } = provider(fixture);
    const services = `/accounts/${account}/workers/services/${worker}`;
    const agents = [];
    const flags = await gatedSatelliteUpload({
      account,
      worker,
      token: 'synthetic-write-token',
      reserve: async () => {},
      verifyDeployment: async () => {},
      revalidate: async () => {},
      wallClock: () => before,
      cloudflare: async (url, init) => {
        assert.equal(init.method, 'GET');
        if (url.pathname.endsWith(services))
          return Response.json({ success: true, result: fixture.service });
        agents.push(init.headers.get('user-agent'));
        return Response.json(await read(url.href));
      },
      execute: async (gateBase, token) => {
        const seen = [];
        for (let call = 0; call < 2; call += 1) {
          const response = await fetch(gateBase + services, {
            headers: {
              authorization: `Bearer ${token}`,
              'user-agent': expectedCfUserAgent(),
            },
          });
          const { result } = await response.json();
          seen.push(result.default_environment.script.last_deployed_from);
        }
        return seen;
      },
    });
    assert.deepEqual(flags, [undefined, 'api'], worker);
    assert.ok(agents.length > 0);
    assert.ok(agents.every((agent) => agent === GATE_READ_USER_AGENT));
  }
});
