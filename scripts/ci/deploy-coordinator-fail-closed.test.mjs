// FC-1 / FC-2 / FC-4 (Desk ruling RULING-DEPLOY-COORDINATOR-FAIL-CLOSED-20261207):
// every production project fails closed under enforce, and break-glass is the
// only way past a coordinator outage.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROJECTS } from '../../apps/deploy-coordinator/src/projects.ts';
import {
  authorizeBreakGlass,
  confirmBreakGlass,
  isCoordinatorOutage,
  parseBreakGlass,
} from './deploy-coordinator-break-glass.mjs';
import { begin, createClient, finish } from './deploy-coordinator-client.mjs';
import { requiresGrant } from './deploy-coordinator-grant-policy.mjs';
import {
  allowTasksRecovery,
  isTasksRecoveryContext,
} from './tasks-coordinator-recovery.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOW = Date.parse('2026-12-07T01:00:00Z');
const ID = '11111111-1111-4111-8111-111111111111';
const iso = (offsetMs) =>
  new Date(NOW + offsetMs).toISOString().replace('.000Z', 'Z');
const bgFor = (project, offsetMs = 60 * 60_000, id = 'BG-20261207-01') =>
  `${id};${project};${iso(0)};${iso(offsetMs)};iris`;
const ENV = {
  DEPLOY_COORDINATOR_MODE: 'enforce',
  DEPLOY_COORDINATOR_ORIGIN: 'https://coordinator.test',
  DC_ENVIRONMENT: 'production',
  DC_MAX_WAIT_MINUTES: '2',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://tokens.test/request',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
  GITHUB_RUN_ID: '42',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_JOB: 'deploy',
  GITHUB_SHA: 'a'.repeat(40),
  DC_ARTIFACT_ID: 'receipt',
  DC_ARTIFACT_DIGEST: `sha256:${'d'.repeat(64)}`,
};
const created = { body: { deployment: { id: ID, status: 'queued' } } };

// `coordinator` decides each non-token request: an Error is a transport
// failure, anything else is a { status, body } reply.
function harness(project, env, coordinator) {
  const calls = [];
  const logs = [];
  const fetch = async (url, init) => {
    if (url.startsWith('https://tokens.test/'))
      return new Response(JSON.stringify({ value: 'oidc-token' }));
    const { pathname } = new URL(url);
    calls.push(`${init.method} ${pathname}`);
    const next = coordinator(pathname, init);
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), {
      status: next.status ?? 200,
    });
  };
  const client = createClient({
    env: { ...ENV, DC_PROJECT: project, ...env },
    fetch,
    sleep: async () => {},
    log: (line) => logs.push(line),
  });
  const deps = {
    now: () => NOW,
    sleep: async () => {},
    writeState: () => {},
    startHeartbeat: () => {},
  };
  return { client, deps, calls, logs };
}

// Refusals answer with a code the client must treat as a decision, even when
// the status is 5xx; a missing token is a workflow defect, not an outage.
const REFUSALS = [
  [503, 'STOPPED'],
  [409, 'STOPPED'],
  [409, 'CONFLICT'],
  [429, 'BUDGET_EXHAUSTED'],
  [503, 'BUDGET_EXHAUSTED'],
  [400, 'BAD_REF'],
  [403, 'BAD_WORKFLOW'],
  [400, 'BAD_EVENT'],
  [401, 'UNAUTHORIZED'],
  [403, 'FORBIDDEN'],
  [409, 'LEASE_LAPSED'],
  [409, 'LEASE_EXPIRED'],
  [503, 'LEASE_SETUP_FAILED'],
  [409, 'STALE_GRANT'],
  [500, 'STALE_GRANT'],
  [404, 'NOT_FOUND'],
  [200, undefined],
];
function assertNeverOverridesRefusal(authorize) {
  const raw = bgFor('database');
  const attempt = (response) =>
    authorize({ raw, project: 'database', response, nowMs: NOW }).ok;
  for (const [status, error] of REFUSALS)
    assert.equal(
      attempt({ ok: false, status, body: error && { error } }),
      false,
      `${status} ${error}`
    );
  assert.equal(
    attempt({ ok: false, status: 0, body: { error: 'NO_ID_TOKEN' } }),
    false
  );
  assert.equal(attempt(null), false);
}

const down = () => new TypeError('fetch failed');
const outages = {
  'transport failure': () => down(),
  500: () => ({ status: 500, body: { error: 'INTERNAL' } }),
  503: () => ({ status: 503, body: { error: 'UNAVAILABLE' } }),
  'claim 502 after registration': (pathname) =>
    pathname.endsWith('/deployments') ? created : { status: 502, body: null },
};
const production = PROJECTS.map((project) => project.id);

// The assertions every implementation of the policy must satisfy; the mutant
// tests below run them against deliberately broken copies.
async function assertEveryProjectFailsClosed(policy, beginFn = begin) {
  for (const project of production) {
    assert.equal(
      policy.requiresGrant({
        mode: 'enforce',
        environment: 'production',
        project,
      }),
      true,
      `${project} must require a grant in production enforce`
    );
  }
  for (const [name, coordinator] of Object.entries(outages)) {
    for (const project of production) {
      const h = harness(project, {}, coordinator);
      await assert.rejects(
        beginFn(h.client, h.deps),
        undefined,
        `${project}: ${name} must block the publish`
      );
    }
  }
}

describe('FC-1: every production project fails closed', () => {
  test('the catalog lists the projects the audit reported fail-open', () => {
    for (const id of [
      'database',
      'gateway',
      'mastermind',
      'colab',
      'lettin',
      'parley',
      ...PROJECTS.filter((p) => p.id.startsWith('web-')).map((p) => p.id),
    ])
      assert.ok(production.includes(id), `${id} is a catalog project`);
    assert.ok(production.length >= 41);
  });

  test('requiresGrant is true for every catalog project and any new one', () => {
    for (const project of [...production, 'a-project-added-later'])
      assert.equal(
        requiresGrant({ mode: 'enforce', environment: 'production', project }),
        true
      );
    for (const [mode, environment] of [
      ['observe', 'production'],
      ['off', 'production'],
      ['enforce', 'staging'],
      ['enforce', 'preview'],
    ])
      assert.equal(
        requiresGrant({ mode, environment, project: 'apps' }),
        false
      );
  });

  test('a production outage blocks begin for every catalog project', async () => {
    await assertEveryProjectFailsClosed({ requiresGrant });
  });

  test('a missing ID token blocks begin for every catalog project', async () => {
    for (const project of production) {
      const h = harness(
        project,
        {
          ACTIONS_ID_TOKEN_REQUEST_URL: '',
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: '',
        },
        () => ({ body: {} })
      );
      await assert.rejects(begin(h.client, h.deps), /NO_ID_TOKEN/);
      assert.deepEqual(h.calls, []);
    }
  });

  test('the CLI exits 1 with publish=false when the token is missing', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dc-cli-'));
    try {
      for (const project of ['database', 'gateway', 'web-ai-api', 'apps']) {
        const output = path.join(dir, `${project}.out`);
        writeFileSync(output, '');
        const result = spawnSync(
          process.execPath,
          [path.join(HERE, 'deploy-coordinator-client.mjs'), 'begin'],
          {
            env: {
              PATH: process.env.PATH,
              ...ENV,
              DC_PROJECT: project,
              ACTIONS_ID_TOKEN_REQUEST_URL: '',
              GITHUB_OUTPUT: output,
              RUNNER_TEMP: dir,
            },
            encoding: 'utf8',
          }
        );
        assert.equal(result.status, 1, `${project}: ${result.stderr}`);
        assert.match(readFileSync(output, 'utf8'), /publish=false/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('observe, staging and preview keep publishing through an outage', async () => {
    for (const [env, label] of [
      [{ DEPLOY_COORDINATOR_MODE: 'observe' }, 'observe production'],
      [{ DC_ENVIRONMENT: 'staging' }, 'enforce staging'],
      [{ DC_ENVIRONMENT: 'preview' }, 'enforce preview'],
    ]) {
      const h = harness('calendar', env, () => down());
      const result = await begin(h.client, h.deps);
      assert.equal(result.publish, true, label);
      assert.equal(result.grant, null, label);
      assert.equal(result.breakGlass, undefined, label);
    }
  });

  test('a refusal blocks a production publish whatever the project', async () => {
    for (const project of production) {
      const h = harness(project, {}, (pathname) =>
        pathname.endsWith('/deployments')
          ? { status: 403, body: { error: 'FORBIDDEN' } }
          : { body: {} }
      );
      await assert.rejects(begin(h.client, h.deps), /FORBIDDEN/);
    }
  });
});

describe('FC-4 mutants: a broken policy or client is caught', () => {
  const copyClient = (mutate) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dc-mutant-'));
    mkdirSync(path.join(dir, 'ci'));
    for (const file of readdirSync(HERE))
      if (
        /^(deploy-coordinator-.*|tasks-coordinator-recovery)\.mjs$/.test(
          file
        ) &&
        !file.endsWith('.test.mjs')
      )
        copyFileSync(path.join(HERE, file), path.join(dir, 'ci', file));
    mutate(path.join(dir, 'ci'));
    return dir;
  };
  const replaceOnce = (file, from, to) => {
    const source = readFileSync(file, 'utf8');
    assert.ok(source.includes(from), `mutation target missing: ${from}`);
    writeFileSync(file, source.replace(from, to));
  };

  test('dropping any one project from the policy is detected', async () => {
    for (const dropped of production) {
      const policy = {
        requiresGrant: ({ mode, environment, project }) =>
          project !== dropped && requiresGrant({ mode, environment, project }),
      };
      await assert.rejects(
        assertEveryProjectFailsClosed(policy),
        /must require a grant/,
        `dropping ${dropped} was not detected`
      );
    }
  });

  test('restoring the production bypass branch is detected', async () => {
    const dir = copyClient((ci) => {
      replaceOnce(
        path.join(ci, 'deploy-coordinator-client.mjs'),
        'const strictQueue = requiresGrant(config);',
        'const strictQueue = false;'
      );
    });
    try {
      const mutant = await import(
        pathToFileURL(path.join(dir, 'ci', 'deploy-coordinator-client.mjs'))
      );
      const policy = await import(
        pathToFileURL(
          path.join(dir, 'ci', 'deploy-coordinator-grant-policy.mjs')
        )
      );
      await assert.rejects(
        assertEveryProjectFailsClosed(policy, mutant.begin),
        (error) => error.name === 'AssertionError'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('honouring break-glass for a refusal is detected', async () => {
    const dir = copyClient((ci) => {
      replaceOnce(
        path.join(ci, 'deploy-coordinator-break-glass.mjs'),
        "if (isRefusalCode(code) || code === 'NO_ID_TOKEN') return false;",
        ''
      );
    });
    try {
      const mutant = await import(
        pathToFileURL(
          path.join(dir, 'ci', 'deploy-coordinator-break-glass.mjs')
        )
      );
      assert.throws(
        () => assertNeverOverridesRefusal(mutant.authorizeBreakGlass),
        (error) => error.name === 'AssertionError'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('FC-2: break-glass', () => {
  const project = 'database';
  const ok = (raw, response, overrides = {}) =>
    authorizeBreakGlass({ raw, project, response, nowMs: NOW, ...overrides });
  const transport = { ok: false, status: 0, body: { error: 'TypeError' } };

  test('parses only the exact format', () => {
    assert.equal(parseBreakGlass(bgFor(project)).ok, true);
    const set = iso(0);
    const until = iso(60_000);
    for (const raw of [
      '',
      undefined,
      `BG-20261207-01;${project};${set};${until};iris;extra`,
      `BG-20261207-01;${project};${set};${until}`,
      `BG-20261207-01;${project};${until};iris`,
      `BG-20261207-01;${project};${set};${until};admin`,
      `bg-20261207-01;${project};${set};${until};iris`,
      `20261207-01;${project};${set};${until};iris`,
      `BG-20261207-01;${project};${set};2026-12-07T02:00:00.000Z;iris`,
      `BG-20261207-01;${project};${set};2026-12-07T02:00:00+07:00;iris`,
      `BG-20261207-01;${project};2026-02-31T02:00:00Z;${until};iris`,
      `BG-20261207-01; ${project};${set};${until};iris`,
      ` BG-20261207-01;${project};${set};${until};iris`,
      `BG-20261207-01;${project};${set};${until};iris\n`,
      `BG-20261207-01;Database;${set};${until};iris`,
    ])
      assert.equal(parseBreakGlass(raw).ok, false, JSON.stringify(raw));
  });

  test('is accepted for transport and 5xx failures with a valid variable', () => {
    for (const response of [
      transport,
      { ok: false, status: 500, body: { error: 'INTERNAL' } },
      { ok: false, status: 502, body: null },
      { ok: false, status: 503, body: { error: 'UNAVAILABLE' } },
    ])
      assert.equal(ok(bgFor(project), response).ok, true, response.status);
  });

  test('is refused for an expired, wrong-project, malformed or too-long variable', () => {
    assert.equal(
      ok(bgFor(project, -1000), transport).reason,
      'BREAK_GLASS_EXPIRED'
    );
    assert.equal(
      ok(bgFor(project, 0), transport).reason,
      'BREAK_GLASS_EXPIRED'
    );
    assert.equal(
      ok(bgFor('gateway'), transport).reason,
      'BREAK_GLASS_WRONG_PROJECT'
    );
    assert.equal(
      ok('BG-1;database', transport).reason,
      'BREAK_GLASS_MALFORMED'
    );
    assert.equal(ok('', transport).reason, 'BREAK_GLASS_NOT_SET');
    assert.equal(
      ok(bgFor(project, 2 * 60 * 60_000 + 1000), transport).reason,
      'BREAK_GLASS_EXPIRY_TOO_FAR'
    );
    assert.equal(ok(bgFor(project, 2 * 60 * 60_000), transport).ok, true);
  });

  test('never overrides a coordinator refusal', () => {
    assertNeverOverridesRefusal(authorizeBreakGlass);
    assert.equal(
      isCoordinatorOutage({ ok: true, status: 200, body: {} }),
      false
    );
  });

  test('begin publishes under break-glass only on an outage and names the id', async () => {
    for (const [name, coordinator] of Object.entries(outages)) {
      const h = harness(
        project,
        { DEPLOY_COORDINATOR_BREAK_GLASS: bgFor(project) },
        coordinator
      );
      const result = await begin(h.client, h.deps);
      assert.equal(result.publish, true, name);
      assert.equal(result.grant, null, name);
      assert.equal(result.breakGlass.id, 'BG-20261207-01', name);
      assert.ok(
        h.logs.some((line) =>
          /^::error title=Deploy coordinator break-glass::BG-20261207-01 /.test(
            line
          )
        ),
        name
      );
    }
  });

  test('begin refuses an invalid variable or a refusal even with break-glass set', async () => {
    const refusals = [
      { status: 503, body: { error: 'STOPPED' } },
      { status: 409, body: { error: 'CONFLICT' } },
      { status: 429, body: { error: 'BUDGET_EXHAUSTED' } },
      { status: 403, body: { error: 'BAD_WORKFLOW' } },
      { status: 401, body: { error: 'UNAUTHORIZED' } },
      { status: 403, body: { error: 'FORBIDDEN' } },
      { status: 409, body: { error: 'LEASE_LAPSED' } },
      { status: 409, body: { error: 'STALE_GRANT' } },
    ];
    for (const refusal of refusals) {
      const h = harness(
        project,
        { DEPLOY_COORDINATOR_BREAK_GLASS: bgFor(project) },
        () => refusal
      );
      await assert.rejects(
        begin(h.client, h.deps),
        undefined,
        refusal.body.error
      );
    }
    for (const raw of [
      bgFor(project, -1000),
      bgFor('gateway'),
      'BG-1;database',
      bgFor(project, 3 * 60 * 60_000),
    ]) {
      const h = harness(project, { DEPLOY_COORDINATOR_BREAK_GLASS: raw }, () =>
        down()
      );
      await assert.rejects(begin(h.client, h.deps), /registration failed/, raw);
    }
    const noToken = harness(
      project,
      {
        DEPLOY_COORDINATOR_BREAK_GLASS: bgFor(project),
        ACTIONS_ID_TOKEN_REQUEST_URL: '',
      },
      () => down()
    );
    await assert.rejects(begin(noToken.client, noToken.deps), /NO_ID_TOKEN/);
  });

  test('a stop, a hold or an observed busy lane is never bypassed', async () => {
    const withBg = { DEPLOY_COORDINATOR_BREAK_GLASS: bgFor(project) };
    const decide = (decision, then) => {
      let claims = 0;
      return (pathname) => {
        if (pathname.endsWith('/deployments')) return created;
        if (pathname.endsWith('/skip')) return { body: {} };
        claims += 1;
        return claims === 1 ? { body: decision } : then;
      };
    };
    const stopped = harness(
      project,
      withBg,
      decide({ decision: 'stopped' }, down())
    );
    await assert.rejects(
      begin(stopped.client, stopped.deps),
      /PRODUCTION_STOPPED/
    );
    const busy = harness(
      project,
      { ...withBg, DC_MAX_WAIT_MINUTES: '10' },
      decide(
        { decision: 'wait', retryAfterSeconds: 30 },
        { status: 503, body: null }
      )
    );
    await assert.rejects(
      begin(busy.client, busy.deps),
      /QUEUE_CLAIM_UNAVAILABLE/
    );
    const held = harness(
      project,
      withBg,
      decide({ decision: 'held' }, { body: {} })
    );
    assert.equal((await begin(held.client, held.deps)).publish, false);
  });

  test('check accepts a recorded use only until its window closes', () => {
    const recorded = (overrides = {}) => ({
      id: 'BG-20261207-01',
      project,
      approver: 'iris',
      setAt: iso(0),
      expiresAt: iso(60 * 60_000),
      ...overrides,
    });
    const confirm = (record, nowMs = NOW) =>
      confirmBreakGlass(record, { project, nowMs });
    assert.equal(confirm(recorded()).ok, true);
    assert.equal(
      confirm(recorded(), NOW + 61 * 60_000).reason,
      'BREAK_GLASS_EXPIRED'
    );
    assert.equal(
      confirm(recorded({ project: 'gateway' })).reason,
      'BREAK_GLASS_WRONG_PROJECT'
    );
    assert.equal(confirm(recorded({ expiresAt: 'soon' })).ok, false);
    assert.equal(confirm(null).ok, false);
  });

  test('the check phase passes under a valid break-glass and fails once it lapses', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dc-check-'));
    try {
      const run = (stateFileBody) => {
        const stateFile = path.join(dir, 'state.json');
        if (stateFileBody)
          writeFileSync(stateFile, JSON.stringify(stateFileBody));
        else rmSync(stateFile, { force: true });
        return spawnSync(
          process.execPath,
          [path.join(HERE, 'deploy-coordinator-client.mjs'), 'check'],
          {
            env: {
              PATH: process.env.PATH,
              ...ENV,
              DC_PROJECT: project,
              DC_STATE_FILE: stateFile,
            },
            encoding: 'utf8',
          }
        );
      };
      const at = (offsetMs) =>
        new Date(Math.floor(Date.now() / 1000) * 1000 + offsetMs)
          .toISOString()
          .replace('.000Z', 'Z');
      const record = (expiresAt) => ({
        id: 'BG-20261207-01',
        project,
        approver: 'iris',
        setAt: at(-60_000),
        expiresAt,
      });
      assert.equal(
        run({ bypass: true, breakGlass: record(at(60 * 60_000)) }).status,
        0
      );
      const lapsed = run({
        bypass: true,
        breakGlass: record('2026-01-01T00:00:00Z'),
      });
      assert.equal(lapsed.status, 1);
      assert.match(lapsed.stderr, /BREAK_GLASS_EXPIRED/);
      // A bypass marker without break-glass no longer covers production.
      const bare = run({ bypass: true });
      assert.equal(bare.status, 1);
      assert.match(bare.stderr, /LEASE_STATE_MISSING/);
      assert.equal(run(null).status, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('finish writes the receipt with run, sha, project, outcome and version', async () => {
    const receipts = [];
    const h = harness(
      project,
      {
        DEPLOY_COORDINATOR_BREAK_GLASS: bgFor(project),
        DC_JOB_STATUS: 'success',
        DC_ARTIFACT_ID: 'version-9',
        DC_URL: 'https://example.test/',
      },
      () => {
        throw new Error('finish must not call the coordinator');
      }
    );
    const outcome = await finish(h.client, {
      readState: () => ({
        bypass: true,
        breakGlass: {
          id: 'BG-20261207-01',
          project,
          approver: 'iris',
          setAt: iso(0),
          expiresAt: iso(60 * 60_000),
          usedAt: iso(0),
          reason: 'registration failed',
        },
      }),
      removeState: () => {},
      stopHeartbeat: () => {},
      writeReceipt: (receipt) => receipts.push(receipt),
    });
    assert.equal(outcome, 'succeeded');
    assert.equal(receipts.length, 1);
    assert.deepEqual(
      {
        breakGlassId: receipts[0].breakGlassId,
        runId: receipts[0].runId,
        sha: receipts[0].sha,
        project: receipts[0].project,
        outcome: receipts[0].outcome,
        deployedVersion: receipts[0].deployedVersion,
        reconcileBy: receipts[0].reconcileBy,
      },
      {
        breakGlassId: 'BG-20261207-01',
        runId: '42',
        sha: 'a'.repeat(40),
        project,
        outcome: 'succeeded',
        deployedVersion: 'version-9',
        reconcileBy: iso(60 * 60_000),
      }
    );
    assert.ok(h.logs.some((line) => line.includes('BG-20261207-01')));
  });
});

describe('FC-2: rollback recovery is enumerated per project', () => {
  test('only the tasks rollback may proceed past a coordinator transport failure', () => {
    const recovery = production.filter((project) =>
      isTasksRecoveryContext({
        project,
        environment: 'production',
        mode: 'enforce',
      })
    );
    assert.deepEqual(recovery, ['tasks']);
    const transport = { status: 0, transportFailure: true };
    const warn = () => {};
    assert.equal(
      allowTasksRecovery('check-tasks-recovery', transport, warn),
      true
    );
    for (const response of [
      { status: 503, transportFailure: false },
      { status: 0, transportFailure: false },
      { status: 409, body: { error: 'STOPPED' } },
    ])
      assert.equal(
        allowTasksRecovery('check-tasks-recovery', response, warn),
        false
      );
    assert.equal(allowTasksRecovery('check', transport, warn), false);
  });
});
