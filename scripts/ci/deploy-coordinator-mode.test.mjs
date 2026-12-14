import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  begin,
  createClient,
  readConfig,
} from './deploy-coordinator-client.mjs';
import { requiresGrant } from './deploy-coordinator-grant-policy.mjs';

const CLIENT = fileURLToPath(
  new URL('./deploy-coordinator-client.mjs', import.meta.url)
);
const dir = mkdtempSync(join(tmpdir(), 'dc-mode-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// Values that are neither off, observe nor enforce.
const UNKNOWN = ['Enforce', 'enforce ', 'disabled', 'OFF', '', undefined];
const FAIL_CLOSED_ENVS = ['production', undefined, '', 'prod'];

let runs = 0;
// An unreachable coordinator: no OIDC endpoint, so begin cannot be admitted.
function cli(phase, mode, environment, state) {
  runs += 1;
  const output = join(dir, `output-${runs}`);
  const stateFile = join(dir, `state-${runs}`);
  writeFileSync(output, '');
  if (state !== undefined) writeFileSync(stateFile, state);
  const result = spawnSync(process.execPath, [CLIENT, phase], {
    env: {
      PATH: process.env.PATH,
      DC_PROJECT: 'colab',
      DC_STATE_FILE: stateFile,
      DEPLOY_COORDINATOR_ORIGIN: 'https://coordinator.invalid',
      GITHUB_OUTPUT: output,
      ...(environment !== undefined && { DC_ENVIRONMENT: environment }),
      ...(mode !== undefined && { DEPLOY_COORDINATOR_MODE: mode }),
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { status: result.status, output: readFileSync(output, 'utf8') };
}

for (const mode of UNKNOWN) {
  const label = mode === undefined ? 'unset' : JSON.stringify(mode);
  test(`mode ${label} enforces unless environment is staging or preview`, () => {
    const config = (DC_ENVIRONMENT) =>
      readConfig({
        DEPLOY_COORDINATOR_MODE: mode,
        ...(DC_ENVIRONMENT !== undefined && { DC_ENVIRONMENT }),
      }).mode;
    for (const environment of FAIL_CLOSED_ENVS)
      assert.equal(config(environment), 'enforce', String(environment));
    assert.equal(config('staging'), 'off');
    assert.equal(config('preview'), 'off');
  });

  test(`mode ${label} blocks publish during an outage when environment is production, unset or unknown`, () => {
    for (const environment of FAIL_CLOSED_ENVS) {
      const result = cli('begin', mode, environment);
      assert.equal(result.status, 1, String(environment));
      assert.match(result.output, /^publish=false$/m, String(environment));
      assert.doesNotMatch(result.output, /publish=true/, String(environment));
    }
  });
}

test('unset, empty or unknown environment requires a grant and fails closed under enforce', () => {
  for (const environment of FAIL_CLOSED_ENVS) {
    assert.equal(
      requiresGrant({ mode: 'enforce', environment }),
      true,
      String(environment)
    );
    const began = cli('begin', 'enforce', environment);
    assert.equal(began.status, 1, `begin ${String(environment)}`);
    assert.match(began.output, /^publish=false$/m);
    assert.doesNotMatch(began.output, /publish=true/);
    assert.equal(
      cli('check', 'enforce', environment).status,
      1,
      `check ${String(environment)}`
    );
    assert.equal(
      cli('attach', 'enforce', environment).status,
      1,
      `attach ${String(environment)}`
    );
  }
  for (const environment of ['staging', 'preview']) {
    assert.equal(requiresGrant({ mode: 'enforce', environment }), false);
    const began = cli('begin', '', environment);
    assert.equal(began.status, 0, environment);
    assert.match(began.output, /^publish=true$/m, environment);
  }
});

test('check fails closed when environment is empty or unknown even with a state file', () => {
  const bypassState = JSON.stringify({ bypass: true });
  for (const environment of [undefined, '', 'prod']) {
    assert.equal(
      cli('check', 'enforce', environment, bypassState).status,
      1,
      String(environment)
    );
  }
});

test('a client error under an unknown mode fails the production check', () => {
  assert.equal(cli('check', 'Enforce', 'production', 'not json').status, 1);
});

test('the exact words keep their meaning in production', () => {
  for (const mode of ['off', 'observe', 'enforce'])
    assert.equal(
      readConfig({
        DEPLOY_COORDINATOR_MODE: mode,
        DC_ENVIRONMENT: 'production',
      }).mode,
      mode
    );
  assert.match(cli('begin', 'off', 'production').output, /^publish=true$/m);
});

test('an omitted action input reaches the client as an empty mode', () => {
  const action = readFileSync(
    new URL(
      '../../.github/actions/deploy-coordinator/action.yml',
      import.meta.url
    ),
    'utf8'
  );
  const input = /\n {2}mode:\n([\s\S]*?)\n {2}origin:/.exec(action)?.[1] ?? '';
  assert.match(input, /default: ''/);
});

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

test('an invalid environment is refused before the network and break-glass', async () => {
  for (const DC_ENVIRONMENT of [undefined, '', 'prod', 'Production']) {
    let calls = 0;
    const client = createClient({
      env: {
        DC_PROJECT: 'colab',
        DC_ENVIRONMENT,
        DEPLOY_COORDINATOR_ORIGIN: 'https://coordinator.invalid',
        DEPLOY_COORDINATOR_BREAK_GLASS: `BG-test-1;colab;${iso(Date.now() - 60_000)};${iso(Date.now() + 3_600_000)};iris`,
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.invalid/t',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'x',
      },
      fetch: async (url) => {
        if (String(url).startsWith('https://token.invalid'))
          return new Response(JSON.stringify({ value: 'token' }));
        calls += 1;
        return new Response('{}', { status: 502 });
      },
      sleep: async () => {},
      log: () => {},
    });
    await assert.rejects(
      begin(client, {
        now: Date.now,
        sleep: async () => {},
        startHeartbeat: async () => {},
        writeState: () => {},
      }),
      /project and environment inputs are required/,
      String(DC_ENVIRONMENT)
    );
    assert.equal(calls, 0, String(DC_ENVIRONMENT));
  }
});
