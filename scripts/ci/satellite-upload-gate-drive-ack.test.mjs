import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ACK_DEPLOYMENT_ID,
  ACK_EXPIRY_MS,
  ACK_MESSAGE,
  ACK_VERSION_ID,
  ACK_WORKER,
  acknowledgeDriveServingScriptApi,
  GATE_READ_USER_AGENT,
} from './satellite-upload-gate-drive-ack.mjs';
import {
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';

const account = 'a'.repeat(32);
const base = `https://api.cloudflare.com/client/v4/accounts/${account}`;
const v16 = '1c0ffee0-0000-4000-8000-000000000016';
const v18 = '1c0ffee0-0000-4000-8000-000000000018';
const before = Date.parse('2026-12-18T12:00:00Z');
const cfUserAgent = expectedCfUserAgent();

// The tuturuuu-drive state the acknowledgement is pinned to.
function state({ worker = ACK_WORKER, lastDeployedFrom = 'api' } = {}) {
  const script = { id: worker, tags: [], modified_on: '2026-12-01T00:00:00Z' };
  if (lastDeployedFrom !== null) script.last_deployed_from = lastDeployedFrom;
  return {
    worker,
    service: {
      id: worker,
      modified_on: '2026-12-01T00:00:00Z',
      default_environment: { environment: 'production', script },
    },
    deployments: [
      {
        id: ACK_DEPLOYMENT_ID,
        source: 'api',
        created_on: '2026-12-01T00:00:01Z',
        versions: [{ version_id: ACK_VERSION_ID, percentage: 100 }],
      },
      {
        id: '0ddba11a-0000-4000-8000-000000000001',
        created_on: '2026-11-30T00:00:00Z',
        versions: [{ version_id: v16, percentage: 100 }],
      },
    ],
    detail: {
      id: ACK_VERSION_ID,
      number: 17,
      annotations: {
        'workers/message': ACK_MESSAGE,
        'workers/triggered_by': 'version_upload',
      },
    },
    versions: [
      { id: ACK_VERSION_ID, number: 17 },
      { id: v16, number: 16 },
    ],
  };
}

// A provider double for the gate's own reads, for whichever Worker is asked.
function provider(fixture) {
  const reads = [];
  const read = async (target) => {
    const url = new URL(target);
    reads.push(`${url.pathname}${url.search}`);
    const script = `/client/v4/accounts/${account}/workers/scripts/${fixture.worker}`;
    if (fixture.failRead && url.pathname.endsWith(fixture.failRead))
      return { success: false, errors: [{ code: 10000 }] };
    if (fixture.throwRead && url.pathname.endsWith(fixture.throwRead))
      throw new Error('Gate read failed: 500');
    const page = Number(url.searchParams.get('page') ?? '1');
    if (url.pathname === `${script}/deployments`)
      return { success: true, result: { deployments: fixture.deployments } };
    if (url.pathname === `${script}/versions`)
      return {
        success: true,
        result: { items: page === 1 ? fixture.versions : [] },
      };
    if (url.pathname === `${script}/versions/${ACK_VERSION_ID}`)
      return { success: true, result: fixture.detail };
    throw new Error(`unexpected read ${url.pathname}`);
  };
  return { read, reads };
}

async function inspect(fixture, { now = before, allowRewrite } = {}) {
  const { read, reads } = provider(fixture);
  const lines = [];
  const payload = Buffer.from(
    JSON.stringify({ success: true, errors: [], result: fixture.service })
  );
  const outcome = await acknowledgeDriveServingScriptApi({
    payload,
    base,
    worker: fixture.worker,
    read,
    allowRewrite,
    now: () => now,
    log: (line) => lines.push(line),
    summaryPath: '',
  });
  return { outcome, payload, reads, lines };
}

function flagOf(outcome) {
  const script = JSON.parse(outcome.payload.toString('utf8')).result
    .default_environment.script;
  return Object.hasOwn(script, 'last_deployed_from')
    ? script.last_deployed_from
    : null;
}

async function refused(fixture, options) {
  const result = await inspect(fixture, options);
  assert.equal(result.outcome.acknowledged, false);
  assert.equal(result.outcome.payload, result.payload, 'same bytes');
  return result;
}

test('the pinned Drive state is acknowledged once, deleting only the flag', async () => {
  const { outcome, reads, lines } = await inspect(state());
  assert.equal(outcome.acknowledged, true);
  assert.equal(flagOf(outcome), null);
  const script = `/client/v4/accounts/${account}/workers/scripts/${ACK_WORKER}`;
  assert.deepEqual(reads, [
    `${script}/deployments`,
    `${script}/versions/${ACK_VERSION_ID}`,
    `${script}/versions?per_page=100`,
    `${script}/versions?per_page=100&page=2`,
  ]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /removed last_deployed_from=api/u);
});

test('a second claim in the same run is refused', async () => {
  const { reads } = await refused(state(), { allowRewrite: false });
  assert.deepEqual(reads, []);
});

test('any other Worker never matches, even in the pinned state', async () => {
  for (const worker of ['tuturuuu-finance', 'tuturuuu-drive2', 'drive']) {
    const { reads } = await refused(state({ worker }));
    assert.deepEqual(reads, [], worker);
  }
});

test('the active deployment must serve the pinned version', async () => {
  const fixture = state();
  fixture.deployments[0].versions = [{ version_id: v16, percentage: 100 }];
  const { lines } = await refused(fixture);
  assert.match(lines[0], /active deployment/u);
});

test('the active deployment must be the pinned deployment', async () => {
  const fixture = state();
  fixture.deployments[0].id = '0ddba11a-0000-4000-8000-000000000002';
  await refused(fixture);
  const reordered = state();
  reordered.deployments.reverse();
  await refused(reordered);
});

test('split or partial traffic is refused', async () => {
  const split = state();
  split.deployments[0].versions = [
    { version_id: ACK_VERSION_ID, percentage: 50 },
    { version_id: v16, percentage: 50 },
  ];
  await refused(split);
  const doubled = state();
  doubled.deployments[0].versions = [
    { version_id: ACK_VERSION_ID, percentage: 100 },
    { version_id: ACK_VERSION_ID, percentage: 0 },
  ];
  await refused(doubled);
  const partial = state();
  partial.deployments[0].versions[0].percentage = 99;
  await refused(partial);
});

test('the serving version must carry the pinned message', async () => {
  for (const message of [
    'b'.repeat(40),
    `drive ${ACK_MESSAGE}`,
    ACK_MESSAGE.toUpperCase(),
    undefined,
  ]) {
    const fixture = state();
    fixture.detail.annotations['workers/message'] = message;
    const { lines } = await refused(fixture);
    assert.match(lines[0], /version message/u, String(message));
  }
  const renumbered = state();
  renumbered.detail.number = 18;
  await refused(renumbered);
});

test('a version newer than the pinned one is refused', async () => {
  const fixture = state();
  fixture.versions.unshift({ id: v18, number: 18 });
  const { lines } = await refused(fixture);
  assert.match(lines[0], /newer version/u);
  const duplicate = state();
  duplicate.versions.push({ id: v18, number: 17 });
  await refused(duplicate);
  const unnumbered = state();
  unnumbered.versions.push({ id: v18 });
  await refused(unnumbered);
});

test('the hard expiry refuses at exactly 2026-12-31T00:00:00Z and after it', async () => {
  assert.equal(ACK_EXPIRY_MS, Date.parse('2026-12-31T00:00:00Z'));
  for (const now of [
    Date.parse('2026-12-31T00:00:00Z'),
    Date.parse('2026-12-31T00:00:00.001Z'),
    Date.parse('2027-01-01T00:00:00Z'),
    Number.NaN,
  ]) {
    const { reads, lines } = await refused(state(), { now });
    assert.deepEqual(reads, [], String(now));
    assert.match(lines[0], /expired/u);
  }
  const lastMoment = await inspect(state(), {
    now: Date.parse('2026-12-30T23:59:59.999Z'),
  });
  assert.equal(lastMoment.outcome.acknowledged, true);
});

test('a services record not flagged exactly "api" passes through unchanged', async () => {
  for (const lastDeployedFrom of ['cf_cli', 'dash', 'API', '', null]) {
    const { reads, lines } = await refused(state({ lastDeployedFrom }));
    assert.deepEqual(reads, [], String(lastDeployedFrom));
    assert.deepEqual(lines, []);
  }
  const failed = Buffer.from('{"success":false,"errors":[]}');
  const unparseable = Buffer.from('{"success":true,');
  for (const payload of [failed, unparseable]) {
    const outcome = await acknowledgeDriveServingScriptApi({
      payload,
      base,
      worker: ACK_WORKER,
      read: async () => assert.fail('no read'),
      now: () => before,
      summaryPath: '',
    });
    assert.equal(outcome.payload, payload);
  }
});

test('any read failure refuses', async () => {
  const deployments = '/deployments';
  const detail = `/versions/${ACK_VERSION_ID}`;
  const list = '/versions';
  for (const failRead of [deployments, detail, list]) {
    const fixture = state();
    fixture.failRead = failRead;
    const { lines } = await refused(fixture);
    assert.match(lines[0], /history read/u, failRead);
  }
  const thrown = state();
  thrown.throwRead = deployments;
  await refused(thrown);
  const malformed = state();
  malformed.deployments = undefined;
  await refused(malformed);
});

// Through the gate: cf's services read, the gate's own reads, what cf sees.
async function throughGate(
  fixture,
  routes,
  { wallClock = () => before, concurrent = false } = {}
) {
  const { read } = provider(fixture);
  const upstream = [];
  const bodies = [];
  const servicePath = `/client/v4/accounts/${account}/workers/services/${fixture.worker}`;
  const settingsPath = `/client/v4/accounts/${account}/workers/scripts/${fixture.worker}/settings`;
  const statuses = await gatedSatelliteUpload({
    account,
    worker: fixture.worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    wallClock,
    cloudflare: async (url, init) => {
      upstream.push([
        init.method,
        url.pathname,
        init.headers.get('user-agent'),
        init.headers.get('authorization'),
      ]);
      // A flagged services-shaped body on another allowed path.
      if (url.pathname === settingsPath)
        return Response.json({ success: true, result: fixture.service });
      if (url.pathname === servicePath) {
        fixture.onServiceRead?.();
        if (fixture.serviceJsonStatus)
          return Response.json(
            { success: true, result: fixture.service },
            { status: fixture.serviceJsonStatus }
          );
        if (fixture.serviceStatus)
          return new Response('upstream unavailable', {
            status: fixture.serviceStatus,
          });
        return Response.json({ success: true, result: fixture.service });
      }
      if (fixture.readStatus)
        return new Response('{}', { status: fixture.readStatus });
      await fixture.readBarrier;
      return Response.json(await read(url.href));
    },
    execute: async (gateBase, token) => {
      const call = async (route) => {
        const response = await fetch(gateBase + route, {
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
        });
        return [response.status, await response.text()];
      };
      const results = [];
      if (concurrent) results.push(...(await Promise.all(routes.map(call))));
      else for (const route of routes) results.push(await call(route));
      bodies.push(...results.map(([, body]) => body));
      return results.map(([status]) => status);
    },
  });
  return { statuses, upstream, bodies };
}

const flagIn = (body) =>
  JSON.parse(body).result.default_environment.script.last_deployed_from;

test('the gate acknowledges one Drive services read and reads with GET as itself', async () => {
  const services = `/accounts/${account}/workers/services/${ACK_WORKER}`;
  const { statuses, upstream, bodies } = await throughGate(state(), [
    services,
    services,
  ]);
  assert.deepEqual(statuses, [200, 200]);
  assert.equal(flagIn(bodies[0]), undefined);
  assert.equal(flagIn(bodies[1]), 'api', 'the second read fails closed in cf');
  const servicePath = `/client/v4/accounts/${account}/workers/services/${ACK_WORKER}`;
  for (const [method, path, userAgent, authorization] of upstream) {
    assert.equal(method, 'GET');
    assert.equal(authorization, 'Bearer synthetic-write-token');
    assert.equal(
      userAgent,
      path === servicePath ? cfUserAgent : GATE_READ_USER_AGENT
    );
  }
  assert.equal(upstream.length, 2 + 4);
});

test('the gate passes the flag through after expiry, on read errors and for other Workers', async () => {
  const services = `/accounts/${account}/workers/services/${ACK_WORKER}`;
  const expired = await throughGate(state(), [services], {
    wallClock: () => ACK_EXPIRY_MS,
  });
  assert.equal(flagIn(expired.bodies[0]), 'api');
  assert.equal(expired.upstream.length, 1);
  const failing = state();
  failing.readStatus = 500;
  const failed = await throughGate(failing, [services]);
  assert.deepEqual(failed.statuses, [200]);
  assert.equal(flagIn(failed.bodies[0]), 'api');
  const finance = state({ worker: 'tuturuuu-finance' });
  const other = await throughGate(finance, [
    `/accounts/${account}/workers/services/tuturuuu-finance`,
  ]);
  assert.equal(
    other.bodies[0],
    JSON.stringify({ success: true, result: finance.service })
  );
  assert.equal(other.upstream.length, 1);
  const unavailable = state();
  unavailable.serviceStatus = 503;
  const down = await throughGate(unavailable, [services]);
  assert.deepEqual(down.statuses, [503]);
  assert.deepEqual(down.bodies, ['upstream unavailable']);
  assert.equal(down.upstream.length, 1);
});

test('overlapping Drive services reads: exactly one is rewritten', async () => {
  const services = `/accounts/${account}/workers/services/${ACK_WORKER}`;
  const fixture = state();
  let release;
  fixture.readBarrier = new Promise((resolve) => {
    release = resolve;
  });
  let serviceReads = 0;
  // History reads resolve only after both services requests have arrived.
  fixture.onServiceRead = () => {
    serviceReads += 1;
    if (serviceReads === 2) setTimeout(release, 50);
  };
  const { statuses, bodies } = await throughGate(
    fixture,
    [services, services],
    { concurrent: true }
  );
  assert.deepEqual(statuses, [200, 200]);
  assert.equal(serviceReads, 2);
  const flags = bodies.map(flagIn).sort();
  assert.deepEqual(flags, ['api', undefined]);
});

test('the gate rewrites only a 200 response on the services path', async () => {
  const settings = state();
  const other = await throughGate(settings, [
    `/accounts/${account}/workers/scripts/${ACK_WORKER}/settings`,
  ]);
  assert.deepEqual(other.statuses, [200]);
  assert.equal(
    other.bodies[0],
    JSON.stringify({ success: true, result: settings.service })
  );
  assert.equal(other.upstream.length, 1);
  const extra = await throughGate(state(), [
    `/accounts/${account}/workers/services/${ACK_WORKER}/environments`,
  ]);
  assert.deepEqual(extra.statuses, [409], 'the proxy refuses an extra segment');
  assert.equal(extra.upstream.length, 0);
  const accepted = state();
  accepted.serviceJsonStatus = 202;
  const notOk = await throughGate(accepted, [
    `/accounts/${account}/workers/services/${ACK_WORKER}`,
  ]);
  assert.deepEqual(notOk.statuses, [202]);
  assert.equal(
    notOk.bodies[0],
    JSON.stringify({ success: true, result: accepted.service })
  );
  assert.equal(notOk.upstream.length, 1);
});

test('a version id sharing the pinned prefix is refused', async () => {
  const fixture = state();
  const nearMiss = 'ab546405-92c0-44f2-9b55-59b433c79360';
  assert.notEqual(nearMiss, ACK_VERSION_ID);
  fixture.deployments[0].versions = [{ version_id: nearMiss, percentage: 100 }];
  const { lines } = await refused(fixture);
  assert.match(lines[0], /active deployment/u);
  const shortPrefix = state();
  shortPrefix.deployments[0].versions = [
    { version_id: 'ab546405-0000-4000-8000-000000000000', percentage: 100 },
  ];
  await refused(shortPrefix);
});
