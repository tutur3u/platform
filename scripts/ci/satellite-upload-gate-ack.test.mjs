import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';

import {
  acknowledgeGatedScriptApiWrite,
  GATE_READ_USER_AGENT,
  isAcknowledgeableVersion,
  isFlaggedService,
  isPublisherMessage,
} from './satellite-upload-gate-ack.mjs';
import {
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';

// The tuturuuu-finance state after run 49722631984 (IRI-804), with synthetic
// annotation values in the publishers' formats.
const account = 'a'.repeat(32);
const base = `https://api.cloudflare.com/client/v4/accounts/${account}`;
const finance = 'tuturuuu-finance';
const modifiedOn = '2026-12-16T05:06:14.527245Z';
const later = '2026-12-16T05:06:14.527246Z';
const v21 = 'c6c3fd78-1080-41cf-b353-8a017b609685';
const v20 = '07a6dca1-64dc-419c-a177-7d9f43b1e7ab';
const v19 = '4e035215-d6c5-441d-9a9f-4fc026221034';
const sha = '1'.repeat(40);
const digest = '2'.repeat(64);
const cfUserAgent = expectedCfUserAgent();
// Step summaries for the acknowledgements these tests expect.
const summaryDir = mkdtempSync(join(tmpdir(), 'gate-ack-summaries-'));
after(() => rmSync(summaryDir, { recursive: true, force: true }));
let summaries = 0;
const summaryFile = () => join(summaryDir, `summary-${(summaries += 1)}.md`);

function state({
  worker = finance,
  message = sha,
  tag = digest,
  lastDeployedFrom = 'api',
} = {}) {
  const annotations = {
    'workers/message': message,
    'workers/triggered_by': 'version_upload',
  };
  if (tag !== undefined) annotations['workers/tag'] = tag;
  return {
    worker,
    service: {
      id: worker,
      created_on: '2026-10-26T06:34:20.11016Z',
      modified_on: modifiedOn,
      default_environment: {
        environment: 'production',
        created_on: '2026-10-26T06:34:20.11016Z',
        modified_on: modifiedOn,
        script: {
          id: worker,
          tag: 'f'.repeat(32),
          tags: [],
          last_deployed_from: lastDeployedFrom,
          created_on: '2026-10-26T06:34:20.11016Z',
          modified_on: modifiedOn,
        },
      },
    },
    versions: [
      { id: v21, number: 21 },
      { id: v20, number: 20 },
      { id: v19, number: 19 },
    ],
    details: {
      [v21]: { id: v21, number: 21, annotations, metadata: {} },
    },
    workerVersions: {
      [v21]: { id: v21, number: 21, source: 'api', created_on: modifiedOn },
    },
    deployments: [
      {
        id: '63ab6cfd-4061-449e-b682-12ae8dd1be5c',
        source: 'cf_cli',
        created_on: '2026-12-11T11:41:36.28695Z',
        versions: [{ version_id: v20, percentage: 100 }],
      },
      {
        id: 'dccabaaa-0000-4000-8000-000000000000',
        source: 'cf_cli',
        created_on: '2026-12-08T09:40:00.000000Z',
        versions: [{ version_id: v19, percentage: 100 }],
      },
    ],
  };
}

// A provider double for the gate's own reads, answering the paginated
// version and deployment histories the way Cloudflare does.
function provider(fixture) {
  const reads = [];
  const read = async (target) => {
    const url = new URL(target);
    reads.push(`${url.pathname}${url.search}`);
    const script = `/client/v4/accounts/${account}/workers/scripts/${fixture.worker}`;
    const workerObject = `/client/v4/accounts/${account}/workers/workers/${fixture.worker}`;
    const page = Number(url.searchParams.get('page') ?? '1');
    if (fixture.failRead && url.pathname.endsWith(fixture.failRead))
      return { success: false, errors: [{ code: 10000 }] };
    if (url.pathname === `${script}/versions`)
      return {
        success: true,
        result: { items: page === 1 ? fixture.versions : [] },
      };
    if (url.pathname === `${script}/deployments`)
      return {
        success: true,
        result: { deployments: page === 1 ? fixture.deployments : [] },
      };
    const id = url.pathname.split('/').at(-1);
    if (url.pathname === `${script}/versions/${id}`)
      return { success: true, result: fixture.details[id] ?? {} };
    if (url.pathname === `${workerObject}/versions/${id}`)
      return { success: true, result: fixture.workerVersions[id] ?? {} };
    throw new Error(`unexpected read ${url.pathname}`);
  };
  return { read, reads };
}

async function inspect(fixture, options = {}) {
  const { read, reads } = provider(fixture);
  const lines = [];
  const payload = Buffer.from(
    JSON.stringify({ success: true, errors: [], result: fixture.service })
  );
  const outcome = await acknowledgeGatedScriptApiWrite({
    payload,
    base,
    worker: fixture.worker,
    read,
    log: (line) => lines.push(line),
    summaryPath: summaryFile(),
    ...options,
  });
  return { payload, outcome, lines, reads };
}

const unchanged = ({ payload, outcome, lines }, reason) => {
  assert.equal(outcome.acknowledged, false);
  assert.equal(outcome.payload, payload, 'same bytes, same buffer');
  assert.deepEqual(lines, [
    `Satellite upload gate: last_deployed_from=api, no matching acknowledgement (${reason})`,
  ]);
};

test('acknowledges the exact Finance state by deleting only the flag, once, with an audit line', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-ack-summary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const summaryPath = join(dir, 'summary.md');
  const fixture = state();
  const { payload, outcome, lines, reads } = await inspect(fixture, {
    summaryPath,
  });
  assert.equal(outcome.acknowledged, true);
  const before = JSON.parse(payload.toString('utf8'));
  const after = JSON.parse(outcome.payload.toString('utf8'));
  const script = after.result.default_environment.script;
  assert.equal(Object.hasOwn(script, 'last_deployed_from'), false);
  delete before.result.default_environment.script.last_deployed_from;
  assert.deepEqual(after, before, 'no other field changes');
  const line = `removed last_deployed_from=api from the services response for ${finance}: newest version ${v21} (#21) is an undeployed api-source version_upload created at ${modifiedOn}`;
  assert.deepEqual(lines, [`Satellite upload gate ${line}`]);
  assert.equal(readFileSync(summaryPath, 'utf8'), `${line}\n`);
  const scriptPath = `/client/v4/accounts/${account}/workers/scripts/${finance}`;
  assert.deepEqual(reads, [
    `${scriptPath}/versions?per_page=100`,
    `${scriptPath}/versions?per_page=100&page=2`,
    `${scriptPath}/versions/${v21}`,
    `/client/v4/accounts/${account}/workers/workers/${finance}/versions/${v21}`,
    `${scriptPath}/deployments?per_page=100`,
    `${scriptPath}/deployments?per_page=100&page=2`,
  ]);
});

test('the newest version is chosen by number, not by list order', async () => {
  const fixture = state();
  fixture.versions.reverse();
  const { outcome } = await inspect(fixture);
  assert.equal(outcome.acknowledged, true);
});

test('passes every unflagged services response through byte for byte without reading history', async () => {
  for (const lastDeployedFrom of ['dash', 'wrangler', 'cf_cli', 'API', null]) {
    const fixture = state({ lastDeployedFrom });
    if (lastDeployedFrom === null)
      delete fixture.service.default_environment.script.last_deployed_from;
    const result = await inspect(fixture);
    assert.equal(result.outcome.acknowledged, false);
    assert.equal(result.outcome.payload, result.payload);
    assert.deepEqual(result.lines, []);
    assert.deepEqual(result.reads, []);
  }
  const failed = Buffer.from(
    JSON.stringify({ success: false, result: state().service })
  );
  const outcome = await acknowledgeGatedScriptApiWrite({
    payload: failed,
    base,
    worker: finance,
    read: async () => assert.fail('no read'),
    log: () => assert.fail('no log'),
  });
  assert.equal(outcome.payload, failed);
});

test('an unparseable services payload throws so the gate refuses it', async () => {
  await assert.rejects(
    acknowledgeGatedScriptApiWrite({
      payload: Buffer.from('{"success":true,'),
      base,
      worker: finance,
      read: async () => assert.fail('no read'),
    }),
    SyntaxError
  );
});

test('a second rewrite in the same gate run is refused', async () => {
  const result = await inspect(state(), { allowRewrite: false });
  unchanged(result, 'already acknowledged or in progress in this run');
  assert.deepEqual(result.reads, []);
});

test('without a step summary for the audit, the flag stays and nothing is read', async (t) => {
  // CI sets GITHUB_STEP_SUMMARY, which is the parameter's default.
  const saved = process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_STEP_SUMMARY;
  t.after(() => {
    if (saved === undefined) delete process.env.GITHUB_STEP_SUMMARY;
    else process.env.GITHUB_STEP_SUMMARY = saved;
  });
  for (const summaryPath of [undefined, '']) {
    const result = await inspect(state(), { summaryPath });
    unchanged(result, 'no step summary for the audit');
    assert.deepEqual(result.reads, []);
  }
});

// Move the whole Finance state to `at`, with every deployment older.
function at(createdOn) {
  const s = state();
  s.service.modified_on = createdOn;
  s.service.default_environment.modified_on = createdOn;
  s.service.default_environment.script.modified_on = createdOn;
  s.workerVersions[v21].created_on = createdOn;
  s.deployments[0].created_on = '2026-11-01T00:00:00.000000Z';
  s.deployments[1].created_on = '2026-10-31T00:00:00.000000Z';
  return s;
}

test('the acknowledgement window: 2026-11-30T00:00:00Z inclusive to 2026-12-17T00:00:00Z exclusive', async () => {
  for (const [createdOn, accepted] of [
    ['2026-11-29T23:59:59.999999Z', false],
    ['2026-11-30T00:00:00.000000Z', true],
    ['2026-11-30T00:00:00.001000Z', true],
    ['2026-12-16T23:59:59.999000Z', true],
    ['2026-12-17T00:00:00.000000Z', false],
    ['2026-12-17T00:00:00.001000Z', false],
    ['2027-01-15T00:00:00.000000Z', false],
  ]) {
    const result = await inspect(at(createdOn));
    if (accepted) assert.equal(result.outcome.acknowledged, true, createdOn);
    else unchanged(result, 'version history');
  }
});

test('an unwritable step summary stops the rewrite', async () => {
  await assert.rejects(
    inspect(state(), { summaryPath: join(tmpdir(), 'missing-dir-x', 's.md') })
  );
});

test('any failed or malformed history read leaves the flag in place', async () => {
  for (const failRead of [
    '/versions',
    `/scripts/${finance}/versions/${v21}`,
    `/workers/${finance}/versions/${v21}`,
    '/deployments',
  ]) {
    const fixture = state();
    fixture.failRead = failRead;
    unchanged(await inspect(fixture), 'history read');
  }
});

// Each case breaks exactly one conjunct of the acknowledgement.
const serviceCases = [
  ['another Worker', (s) => (s.service.id = 'tuturuuu-pay')],
  [
    'modified_on missing',
    (s) => {
      delete s.service.modified_on;
      delete s.service.default_environment.modified_on;
      delete s.service.default_environment.script.modified_on;
    },
  ],
  [
    'modified_on not a timestamp',
    (s) => {
      s.service.modified_on = '2026-12-16';
      s.service.default_environment.modified_on = '2026-12-16';
      s.service.default_environment.script.modified_on = '2026-12-16';
    },
  ],
  [
    'environment modified_on off by one',
    (s) => (s.service.default_environment.modified_on = later),
  ],
  [
    'script modified_on off by one',
    (s) => (s.service.default_environment.script.modified_on = later),
  ],
];
for (const [name, mutate] of serviceCases)
  test(`service conjunct: ${name}`, async () => {
    const fixture = state();
    mutate(fixture);
    const result = await inspect(fixture);
    unchanged(result, 'service');
    assert.deepEqual(result.reads, []);
  });

const historyCases = [
  [
    'a newer version exists',
    (s) => {
      const v22 = '22222222-2222-4222-8222-222222222222';
      s.versions.push({ id: v22, number: 22 });
      s.details[v22] = { ...s.details[v21], id: v22, number: 22 };
      s.workerVersions[v22] = {
        ...s.workerVersions[v21],
        id: v22,
        number: 22,
        created_on: '2026-12-16T05:07:00.000000Z',
      };
    },
  ],
  [
    'two versions share the newest number',
    (s) =>
      s.versions.push({
        id: '33333333-3333-4333-8333-333333333333',
        number: 21,
      }),
  ],
  ['a version without a number', (s) => delete s.versions[2].number],
  ['detail names another version', (s) => (s.details[v21].id = v20)],
  ['detail number differs', (s) => (s.details[v21].number = 20)],
  [
    'worker version names another version',
    (s) => (s.workerVersions[v21].id = v20),
  ],
  ['worker version number differs', (s) => (s.workerVersions[v21].number = 20)],
  ['source is cf_cli', (s) => (s.workerVersions[v21].source = 'cf_cli')],
  ['source is dash', (s) => (s.workerVersions[v21].source = 'dash')],
  ['source missing', (s) => delete s.workerVersions[v21].source],
  ['created_on off by one', (s) => (s.workerVersions[v21].created_on = later)],
  ['created_on missing', (s) => delete s.workerVersions[v21].created_on],
  ['annotations missing', (s) => delete s.details[v21].annotations],
  ['annotations null', (s) => (s.details[v21].annotations = null)],
  [
    'an extra annotation',
    (s) => (s.details[v21].annotations['workers/alias'] = 'preview'),
  ],
  [
    'triggered by a deployment',
    (s) => (s.details[v21].annotations['workers/triggered_by'] = 'deployment'),
  ],
  [
    'triggered_by missing',
    (s) => delete s.details[v21].annotations['workers/triggered_by'],
  ],
  [
    'message is not a source SHA',
    (s) => (s.details[v21].annotations['workers/message'] = 'hotfix'),
  ],
  [
    'message is an uppercase SHA',
    (s) => (s.details[v21].annotations['workers/message'] = 'A'.repeat(40)),
  ],
  [
    'message names another app',
    (s) => (s.details[v21].annotations['workers/message'] = `pay ${sha}`),
  ],
  [
    'message missing',
    (s) => delete s.details[v21].annotations['workers/message'],
  ],
  [
    'tag is not a digest',
    (s) => (s.details[v21].annotations['workers/tag'] = '2'.repeat(63)),
  ],
  ['tag is null', (s) => (s.details[v21].annotations['workers/tag'] = null)],
  [
    'the active deployment serves it',
    (s) => (s.deployments[0].versions = [{ version_id: v21, percentage: 100 }]),
  ],
  [
    'an older deployment named it',
    (s) =>
      s.deployments[1].versions.push({
        version_id: v21.toUpperCase(),
        percentage: 0,
      }),
  ],
  ['a deployment without versions', (s) => delete s.deployments[1].versions],
  [
    'a deployment entry without a version id',
    (s) => s.deployments[1].versions.push({ percentage: 0 }),
  ],
  ['no deployment at all', (s) => (s.deployments = [])],
  [
    'a newer deployment listed after the first',
    (s) =>
      s.deployments.push({
        id: 'eeeeeeee-0000-4000-8000-000000000000',
        created_on: '2026-12-16T05:06:15.000000Z',
        versions: [{ version_id: v20, percentage: 100 }],
      }),
  ],
  [
    'an older deployment time is not a timestamp',
    (s) => (s.deployments[1].created_on = 'yesterday'),
  ],
  [
    'the active deployment is newer',
    (s) => (s.deployments[0].created_on = '2026-12-16T05:06:15.000000Z'),
  ],
  [
    'the active deployment is at the same millisecond',
    (s) => (s.deployments[0].created_on = '2026-12-16T05:06:14.527000Z'),
  ],
  [
    'the active deployment time is not a timestamp',
    (s) => (s.deployments[0].created_on = '2026-12-11'),
  ],
];
for (const [name, mutate] of historyCases)
  test(`history conjunct: ${name}`, async () => {
    const fixture = state();
    mutate(fixture);
    const result = await inspect(fixture);
    unchanged(
      result,
      /newest number|without a number/u.test(name)
        ? 'version list'
        : 'version history'
    );
  });

// The predicates directly, for shapes the provider double cannot produce.
const direct = () => {
  const s = state();
  return {
    worker: finance,
    modifiedOn,
    newest: s.versions[0],
    detail: s.details[v21],
    version: s.workerVersions[v21],
    deployments: s.deployments,
  };
};

test('the version predicate accepts the Finance shape and refuses malformed inputs', () => {
  assert.equal(isAcknowledgeableVersion(direct()), true);
  const refuse = (mutate) => {
    const input = structuredClone(direct());
    mutate(input);
    assert.equal(isAcknowledgeableVersion(input), false);
  };
  const reid = (input, id) => {
    input.newest.id = id;
    input.detail.id = id;
    input.version.id = id;
  };
  refuse((input) => reid(input, 'not-a-version-id'));
  refuse((input) => {
    input.newest.number = 21.5;
    input.detail.number = 21.5;
    input.version.number = 21.5;
  });
  refuse((input) => {
    input.deployments = [];
  });
  for (const deployments of [undefined, {}, 'deployments'])
    assert.equal(isAcknowledgeableVersion({ ...direct(), deployments }), false);
  const upper = structuredClone(direct());
  reid(upper, v21.toUpperCase());
  assert.equal(isAcknowledgeableVersion(upper), true);
});

test('the service predicate needs the flag and one consistent modified_on', () => {
  const service = () => structuredClone(state().service);
  assert.equal(isFlaggedService(service(), finance), true);
  assert.equal(isFlaggedService(service(), 'tuturuuu-pay'), false);
  const dash = service();
  dash.default_environment.script.last_deployed_from = 'dash';
  assert.equal(isFlaggedService(dash, finance), false);
  assert.equal(isFlaggedService({ id: finance }, finance), false);
  assert.equal(isFlaggedService(undefined, finance), false);
});

test('publisher messages: bare source SHA, or this Worker app and SHA', () => {
  assert.equal(isPublisherMessage(sha, finance), true);
  assert.equal(isPublisherMessage(`finance ${sha}`, finance), true);
  assert.equal(isPublisherMessage(`roadmap ${sha}`, 'tuturuuu-roadmap'), true);
  assert.equal(isPublisherMessage(`chat ${sha}`, 'tuturuuu-chat'), true);
  for (const message of [
    `learn ${sha}`,
    `roadmap ${sha} extra`,
    `roadmap  ${sha}`,
    'roadmap 1234',
    `${sha} roadmap`,
    `__proto__ ${sha}`,
    `toString ${sha}`,
    '',
    undefined,
    42,
  ])
    assert.equal(
      isPublisherMessage(message, 'tuturuuu-roadmap'),
      false,
      String(message)
    );
});

test('a serving Worker in its own publisher shape, without a tag, is acknowledged', async () => {
  const fixture = state({
    worker: 'tuturuuu-roadmap',
    message: `roadmap ${sha}`,
    tag: undefined,
  });
  const { outcome } = await inspect(fixture);
  assert.equal(outcome.acknowledged, true);
});

// Through the gate: the services read cf makes, the gate's own reads, and
// what cf receives.
async function throughGate(fixture, routes) {
  const { read, reads } = provider(fixture);
  const upstream = [];
  const servicePath = `/client/v4/accounts/${account}/workers/services/${fixture.worker}`;
  const bodies = [];
  const previous = process.env.GITHUB_STEP_SUMMARY;
  process.env.GITHUB_STEP_SUMMARY = fixture.noSummary ? '' : summaryFile();
  const statuses = await gatedSatelliteUpload({
    account,
    worker: fixture.worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    cloudflare: async (url, init) => {
      upstream.push([
        url.pathname,
        init.headers.get('user-agent'),
        init.headers.get('authorization'),
      ]);
      if (url.pathname === servicePath) {
        if (fixture.rawService !== undefined)
          return new Response(fixture.rawService, {
            status: fixture.rawStatus ?? 200,
          });
        return Response.json({ success: true, result: fixture.service });
      }
      return Response.json(await read(url.href));
    },
    execute: async (gateBase, token) => {
      const statuses = [];
      for (const route of routes) {
        const response = await fetch(gateBase + route, {
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
        });
        statuses.push(response.status);
        bodies.push(await response.text());
      }
      return statuses;
    },
  });
  if (previous === undefined) delete process.env.GITHUB_STEP_SUMMARY;
  else process.env.GITHUB_STEP_SUMMARY = previous;
  return { statuses, upstream, bodies, reads };
}

test('the gate rewrites one services read at most and reads history as itself', async () => {
  const fixture = state();
  const services = `/accounts/${account}/workers/services/${finance}`;
  const { statuses, upstream, bodies } = await throughGate(fixture, [
    services,
    services,
  ]);
  assert.deepEqual(statuses, [200, 200]);
  const [first, second] = bodies.map((body) => JSON.parse(body));
  assert.equal(
    Object.hasOwn(
      first.result.default_environment.script,
      'last_deployed_from'
    ),
    false
  );
  assert.equal(
    second.result.default_environment.script.last_deployed_from,
    'api',
    'the second read passes through, so cf fails closed'
  );
  const servicePath = `/client/v4/accounts/${account}/workers/services/${finance}`;
  for (const [path, userAgent, authorization] of upstream) {
    assert.equal(authorization, 'Bearer synthetic-write-token');
    assert.equal(
      userAgent,
      path === servicePath ? cfUserAgent : GATE_READ_USER_AGENT,
      path
    );
  }
  assert.equal(upstream.filter(([path]) => path === servicePath).length, 2);
  assert.equal(upstream.length, 2 + 6);
});

test('the gate refuses an unparseable services 200 and passes dash through unchanged', async () => {
  const services = `/accounts/${account}/workers/services/${finance}`;
  const broken = state();
  broken.rawService = '{"success":true,';
  const refused = await throughGate(broken, [services]);
  assert.deepEqual(refused.statuses, [409]);
  const unavailable = state();
  unavailable.rawService = 'upstream unavailable';
  unavailable.rawStatus = 503;
  const failed = await throughGate(unavailable, [services]);
  assert.deepEqual(failed.statuses, [503]);
  assert.deepEqual(failed.bodies, ['upstream unavailable']);
  assert.deepEqual(failed.reads, []);
  const dash = state({ lastDeployedFrom: 'dash' });
  const passed = await throughGate(dash, [services]);
  assert.deepEqual(passed.statuses, [200]);
  assert.equal(
    passed.bodies[0],
    JSON.stringify({ success: true, result: dash.service })
  );
  assert.deepEqual(passed.reads, []);
});

test('the gate acknowledges a non-Finance serving Worker in its publisher shape', async () => {
  const fixture = state({
    worker: 'tuturuuu-roadmap',
    message: `roadmap ${sha}`,
    tag: undefined,
  });
  const services = `/accounts/${account}/workers/services/tuturuuu-roadmap`;
  const { statuses, bodies } = await throughGate(fixture, [services]);
  assert.deepEqual(statuses, [200]);
  assert.equal(
    Object.hasOwn(
      JSON.parse(bodies[0]).result.default_environment.script,
      'last_deployed_from'
    ),
    false
  );
});

test('the gate passes the flag through when the run has no step summary', async () => {
  const fixture = state();
  fixture.noSummary = true;
  const services = `/accounts/${account}/workers/services/${finance}`;
  const { statuses, bodies, reads } = await throughGate(fixture, [services]);
  assert.deepEqual(statuses, [200]);
  assert.equal(
    bodies[0],
    JSON.stringify({ success: true, result: fixture.service })
  );
  assert.deepEqual(reads, []);
});
