import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireMainDispatchPin } from './independent-release-ci.mjs';
import {
  currentVersion,
  requireForwardRelease,
} from './control-worker-release.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';
import { settledServing } from './void-cf-publisher.mjs';

const WORKER = 'tuturuuu-meet-realtime';
const LABEL =
  /^([0-9a-f]{40}) \/ meet-realtime \/ ([1-9]\d{0,19}) \/ ([1-9]\d{0,5})$/u;

export function realtimeVersion(message) {
  const match = typeof message === 'string' && LABEL.exec(message);
  return match ? { source: match[1], run: match[2], attempt: match[3] } : null;
}

export function requireFullRealtimeForward({
  current,
  source,
  token,
  fetcher,
}) {
  // Existing unlabeled versions predate independent publication. Every
  // standalone publication carries the canonical source label.
  return requireForwardRelease({
    live: realtimeVersion(current.message)?.source ?? current.source,
    source,
    release: false,
    token,
    fetcher,
  });
}

function emittedConfig() {
  const directory = 'dist/worker';
  const paths = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(directory, name))
    .filter((path) => {
      const config = JSON.parse(readFileSync(path, 'utf8'));
      return config.name === WORKER && typeof config.main === 'string';
    });
  assert.equal(paths.length, 1, 'Expected one emitted realtime Worker config');
  return paths[0];
}

async function main(mode, env) {
  if (mode === 'config') {
    console.log(emittedConfig());
    return;
  }
  const file = join(env.RUNNER_TEMP, 'meet-release-realtime-preflight.json');
  if (mode === 'full-preimage') {
    const current = await currentVersion('meet-realtime', env);
    await requireFullRealtimeForward({ current, source: env.SOURCE_SHA });
    writeFileSync(
      join(env.RUNNER_TEMP, 'meet-release-realtime-activation.json'),
      JSON.stringify({
        previous: current.version,
        message: env.MEET_REALTIME_RELEASE_MESSAGE,
      }),
      { mode: 0o600 }
    );
    return;
  }
  if (mode === 'before') {
    requireMainDispatchPin(env, env.SOURCE_SHA);
    const { version, message } = await currentVersion('meet-realtime', env);
    const current = realtimeVersion(message);
    await requireForwardRelease({
      live: current?.source,
      source: env.SOURCE_SHA,
      release: true,
    });
    writeFileSync(file, JSON.stringify({ version, source: current.source }), {
      mode: 0o600,
    });
    return;
  }

  const { version: prior } = JSON.parse(readFileSync(file, 'utf8'));
  const { previous } = JSON.parse(
    readFileSync(
      join(env.RUNNER_TEMP, 'meet-release-realtime-activation.json'),
      'utf8'
    )
  );
  assert.equal(
    previous,
    prior,
    'Realtime baseline changed after initial preflight'
  );
  if (mode === 'before-effect') {
    assert.equal(env.DEPLOY_COORDINATOR_MODE, 'enforce');
    const coordinatorEnv = { ...env };
    delete coordinatorEnv.CLOUDFLARE_API_TOKEN;
    execFileSync(
      process.execPath,
      ['scripts/ci/deploy-coordinator-client.mjs', 'check'],
      {
        env: coordinatorEnv,
        stdio: 'inherit',
        timeout: 30_000,
      }
    );
    assertProductionGitRef(env.SOURCE_SHA, undefined, 'main');
    return;
  }
  assert.equal(mode, 'verify');
  const version = settledServing(WORKER);
  assert.notEqual(version, prior);
  const current = await currentVersion('meet-realtime', env);
  assert.equal(current.version, version);
  assert.deepEqual(realtimeVersion(current.message), {
    source: env.SOURCE_SHA,
    run: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
  });
  writeFileSync(
    join(env.RUNNER_TEMP, 'meet-release-realtime-verified.json'),
    JSON.stringify({ previous, version, source: env.SOURCE_SHA }),
    { mode: 0o600 }
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main(process.argv[2], process.env);
  } catch {
    console.error('Meet Realtime source or provider verification failed.');
    process.exitCode = 1;
  }
}
