import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COORDINATOR_ORIGIN,
  DATABASE_PRODUCTION_PATH,
  OPERATOR_ACTOR,
  PROTECTED_STOP_REASON_TERMS,
  runCoordinatorDbProductionState,
} from './coordinator-db-production-state.mjs';
import yamlHelper from './workflow-yaml-test-helper.js';

const { readWorkflow } = yamlHelper;

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const WORKFLOW_PATH = path.join(
  ROOT,
  '.github/workflows/coordinator-db-production-state.yaml'
);

const SECRET_TOKEN = 'op-secret-do-not-leak-9f8e7d6c5b4a';

function baseEnv(overrides = {}) {
  return {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    ACTION: 'read',
    EXPECTED_REVISION: '',
    DEPLOY_COORDINATOR_OPERATOR_TOKEN: SECRET_TOKEN,
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('workflow contract enforces workflow_dispatch on main, minimal permissions, and env-only secret', () => {
  const raw = fs.readFileSync(WORKFLOW_PATH, 'utf8');
  const parsed = readWorkflow('coordinator-db-production-state.yaml');

  assert.deepEqual(Object.keys(parsed.on), ['workflow_dispatch']);
  assert.deepEqual(parsed.on.workflow_dispatch.inputs.action.options, [
    'read',
    'resume',
  ]);
  assert.equal(parsed.on.workflow_dispatch.inputs.action.default, 'read');
  assert.ok(parsed.on.workflow_dispatch.inputs.expected_revision);

  assert.deepEqual(parsed.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(parsed.jobs), [
    'verify-main-reachability',
    'state',
  ]);

  const gate = parsed.jobs['verify-main-reachability'];
  assert.equal(gate.environment, undefined);
  assert.deepEqual(gate.permissions, { contents: 'read' });

  const job = parsed.jobs.state;
  assert.equal(job.needs, 'verify-main-reachability');
  assert.equal(job.environment, 'deploy-coordinator-production');
  assert.deepEqual(job.permissions, { contents: 'read' });
  assert.match(job.if, /needs\.verify-main-reachability\.result == 'success'/u);
  assert.match(job.if, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(job.if, /github\.event_name == 'workflow_dispatch'/u);
  assert.match(job.if, /github\.ref == 'refs\/heads\/main'/u);

  const checkout = job.steps.find((step) =>
    String(step.uses ?? '').startsWith('actions/checkout@')
  );
  assert.ok(checkout);
  assert.equal(checkout.with['persist-credentials'], false);

  const runStep = job.steps.find((step) =>
    String(step.run ?? '').includes('coordinator-db-production-state.mjs')
  );
  assert.ok(runStep);
  assert.equal(
    runStep.env.DEPLOY_COORDINATOR_OPERATOR_TOKEN,
    '${{ secrets.DEPLOY_COORDINATOR_OPERATOR_TOKEN }}'
  );
  assert.doesNotMatch(runStep.run, /\$\{\{/u);
  assert.doesNotMatch(runStep.run, /DEPLOY_COORDINATOR_OPERATOR_TOKEN/u);
  assert.match(runStep.run, /set \+x/u);
  assert.doesNotMatch(raw, /workflows:\s*write/u);
  assert.doesNotMatch(raw, /contents:\s*write/u);
});

test('refuses non-main refs, non-dispatch events, and foreign repositories before any fetch', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({});
  };

  for (const badEnv of [
    baseEnv({ GITHUB_REF: 'refs/tags/release/database/abcdef123456' }),
    baseEnv({ GITHUB_REF: 'refs/heads/production' }),
    baseEnv({ GITHUB_REF: 'refs/heads/feature/test' }),
    baseEnv({ GITHUB_EVENT_NAME: 'push' }),
    baseEnv({ GITHUB_REPOSITORY: 'fork/platform' }),
  ]) {
    await assert.rejects(
      runCoordinatorDbProductionState({ env: badEnv, fetchImpl }),
      /Refusing execution/u
    );
  }
  assert.equal(calls, 0);
});

test('action=read prints only the 4 required fields and never prints the operator token', async () => {
  const requests = [];
  const stdout = [];
  const result = await runCoordinatorDbProductionState({
    env: baseEnv({ ACTION: 'read' }),
    writeStdout: (line) => stdout.push(line),
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return jsonResponse({
        meta: {
          stopped: true,
          stopRevision: 4,
          stopReason: 'manual check',
          stoppedBy: 'user-uuid-123',
          updatedAt: 1765900000000,
          extraSecretField: 'should-not-appear',
        },
        lanes: [{ lane: 'default', deployments: [] }],
      });
    },
  });

  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    `${COORDINATOR_ORIGIN}${DATABASE_PRODUCTION_PATH}`
  );
  assert.equal(requests[0].init.method, 'GET');
  assert.equal(
    requests[0].init.headers.Authorization,
    `Bearer ${SECRET_TOKEN}`
  );
  assert.equal(requests[0].init.headers['X-Deploy-Actor'], OPERATOR_ACTOR);

  const expected = {
    stopped: true,
    stopRevision: 4,
    stopReason: 'manual check',
    stoppedBy: 'user-uuid-123',
  };
  assert.deepEqual(result, expected);
  assert.equal(stdout.length, 1);
  assert.deepEqual(JSON.parse(stdout[0]), expected);
  assert.deepEqual(Object.keys(JSON.parse(stdout[0])), [
    'stopped',
    'stopRevision',
    'stopReason',
    'stoppedBy',
  ]);
  assert.equal(stdout.join('\n').includes(SECRET_TOKEN), false);
});

test('action=resume refuses missing or invalid expected_revision and revision mismatch with zero POSTs', async () => {
  const methods = [];
  const fetchImpl = async (_url, init) => {
    methods.push(init.method);
    return jsonResponse({
      meta: {
        stopped: true,
        stopRevision: 7,
        stopReason: 'temporary pause',
        stoppedBy: 'op',
      },
    });
  };

  for (const badRev of ['', 'abc', '-1', '7.5', '1e2']) {
    await assert.rejects(
      runCoordinatorDbProductionState({
        env: baseEnv({ ACTION: 'resume', EXPECTED_REVISION: badRev }),
        fetchImpl,
      }),
      /expected_revision/u
    );
  }
  assert.deepEqual(methods, []);

  await assert.rejects(
    runCoordinatorDbProductionState({
      env: baseEnv({ ACTION: 'resume', EXPECTED_REVISION: '6' }),
      fetchImpl,
    }),
    /stopRevision mismatch \(observed=7, expected=6\)/u
  );
  assert.deepEqual(methods, ['GET']);
});

test('action=resume refuses every protected stopReason keyword case-insensitively with zero POSTs', async () => {
  const variants = [
    ...PROTECTED_STOP_REASON_TERMS,
    'gh-1292 hold',
    'Scheduled BACKUP window',
    'pitr recovery in progress',
    'Active INCIDENT #42',
    'Security desk lock',
    'KEYGUARD rotation freeze',
  ];

  for (const reason of variants) {
    const methods = [];
    await assert.rejects(
      runCoordinatorDbProductionState({
        env: baseEnv({ ACTION: 'resume', EXPECTED_REVISION: '3' }),
        fetchImpl: async (_url, init) => {
          methods.push(init.method);
          return jsonResponse({
            meta: {
              stopped: true,
              stopRevision: 3,
              stopReason: reason,
              stoppedBy: 'operator',
            },
          });
        },
      }),
      /protected keyword/u
    );
    assert.deepEqual(methods, ['GET'], `expected zero POSTs for "${reason}"`);
  }
});

test('action=resume posts resume with iris-ruling-20261216, reads back stopped=false, and prints only 4 fields', async () => {
  const calls = [];
  const stdout = [];
  const responses = [
    jsonResponse({
      meta: {
        stopped: true,
        stopRevision: 5,
        stopReason: 'stale unrecovered flag',
        stoppedBy: 'staff-1',
        updatedAt: 1765900000000,
      },
    }),
    jsonResponse({ stopped: false, stopRevision: 5, stopReason: null }),
    jsonResponse({
      meta: {
        stopped: false,
        stopRevision: 5,
        stopReason: null,
        stoppedBy: 'staff-1',
        updatedAt: 1765900010000,
      },
    }),
  ];

  const after = await runCoordinatorDbProductionState({
    env: baseEnv({ ACTION: 'resume', EXPECTED_REVISION: '5' }),
    writeStdout: (line) => stdout.push(line),
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers });
      return responses.shift();
    },
  });

  assert.deepEqual(
    calls.map((entry) => [
      entry.method,
      entry.url,
      entry.headers['X-Deploy-Actor'],
    ]),
    [
      [
        'GET',
        `${COORDINATOR_ORIGIN}${DATABASE_PRODUCTION_PATH}`,
        OPERATOR_ACTOR,
      ],
      [
        'POST',
        `${COORDINATOR_ORIGIN}${DATABASE_PRODUCTION_PATH}/resume`,
        OPERATOR_ACTOR,
      ],
      [
        'GET',
        `${COORDINATOR_ORIGIN}${DATABASE_PRODUCTION_PATH}`,
        OPERATOR_ACTOR,
      ],
    ]
  );
  assert.deepEqual(after, {
    stopped: false,
    stopRevision: 5,
    stopReason: null,
    stoppedBy: 'staff-1',
  });
  assert.deepEqual(JSON.parse(stdout[0]), after);
  assert.equal(stdout.join('\n').includes(SECRET_TOKEN), false);
});

test('action=resume fails closed if readback still reports stopped=true or already unstopped', async () => {
  await assert.rejects(
    runCoordinatorDbProductionState({
      env: baseEnv({ ACTION: 'resume', EXPECTED_REVISION: '2' }),
      fetchImpl: async () =>
        jsonResponse({
          meta: {
            stopped: false,
            stopRevision: 2,
            stopReason: null,
            stoppedBy: null,
          },
        }),
    }),
    /already unstopped/u
  );

  const responses = [
    jsonResponse({
      meta: {
        stopped: true,
        stopRevision: 2,
        stopReason: 'benign stop',
        stoppedBy: 'staff-1',
      },
    }),
    jsonResponse({ ok: true }),
    jsonResponse({
      meta: {
        stopped: true,
        stopRevision: 3,
        stopReason: 're-stopped',
        stoppedBy: 'staff-2',
      },
    }),
  ];

  await assert.rejects(
    runCoordinatorDbProductionState({
      env: baseEnv({ ACTION: 'resume', EXPECTED_REVISION: '2' }),
      writeStdout: () => {},
      fetchImpl: async () => responses.shift(),
    }),
    /still reports stopped=true/u
  );
});

test('operator token is never leaked in fetch rejection or HTTP error messages', async () => {
  await assert.rejects(
    runCoordinatorDbProductionState({
      env: baseEnv({ ACTION: 'read' }),
      fetchImpl: async () => {
        throw new Error(`network failure with Bearer ${SECRET_TOKEN}`);
      },
    }),
    (err) => {
      assert.equal(err.message.includes(SECRET_TOKEN), false);
      assert.match(err.message, /\[REDACTED\]/u);
      return true;
    }
  );

  await assert.rejects(
    runCoordinatorDbProductionState({
      env: baseEnv({ ACTION: 'read' }),
      fetchImpl: async () =>
        jsonResponse({ error: `echoed ${SECRET_TOKEN}` }, 500),
    }),
    (err) => {
      assert.equal(err.message.includes(SECRET_TOKEN), false);
      assert.match(err.message, /\[REDACTED\]/u);
      return true;
    }
  );
});
