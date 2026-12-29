import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VERSION_ID } from './cf-build-output-publisher.mjs';
import {
  buildOutputDigest,
  MEET_APPROVAL_MAX_AGE_MS,
  verifyReleaseTuple,
} from './meet-frontend-release-approval.mjs';
import {
  CF_SCRIPT_CONFLICT_MODULE,
  reviewedScriptApiOverride,
} from './meet-frontend-release-override.mjs';
import {
  capture,
  cfCommand,
  publish,
  settledServing,
  verifyVoidCfOutput,
} from './void-cf-publisher.mjs';
import { captureCfPublication } from './cf-publication-command.mjs';

const WORKER = 'tuturuuu-meet';
// Compose retired names so the source scanner can keep rejecting live references.
const ALLOWLIST = new Map(
  JSON.parse(
    readFileSync(new URL('./meet-frontend-release-vars.json', import.meta.url))
  ).map(({ nameParts, reason }) => [nameParts.join('_'), reason])
);

function droppedPlainVars(bindings, proposed) {
  assert.ok(Array.isArray(bindings), 'missing live Worker bindings');
  assert.ok(
    proposed && typeof proposed === 'object' && !Array.isArray(proposed),
    'missing proposed Worker environment'
  );
  return bindings
    .filter(({ type }) => type === 'plain_text' || type === 'json')
    .filter(({ name, type }) => {
      assert.ok(
        typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/u.test(name),
        'invalid live plain variable name'
      );
      return (
        !Object.hasOwn(proposed, name) ||
        proposed[name]?.type !== (type === 'json' ? 'json' : 'text')
      );
    })
    .map(({ name }) => name)
    .sort();
}

function verifyMeetPreimage(live, proposed, expectedVersion, log) {
  assert.ok(VERSION_ID.test(live.versionId), 'invalid live Meet version ID');
  if (expectedVersion) {
    assert.ok(
      VERSION_ID.test(expectedVersion),
      'invalid expected Meet version ID'
    );
    assert.ok(
      expectedVersion === live.versionId,
      'serving Meet version differs from the reviewed version'
    );
  }
  const dropped = droppedPlainVars(live.version.bindings, proposed);
  const blocked = dropped.filter((name) => !ALLOWLIST.has(name));
  assert.ok(
    blocked.length === 0,
    `Meet upload would drop unapproved plain variables: ${blocked.join(', ')}`
  );
  for (const name of dropped)
    log(`Meet plain variable removal: ${name}. ${ALLOWLIST.get(name)}`);
}

// Keep the reviewed module and the CLI that imports it on the same install.
export function meetCfPackagePath() {
  const manifest = createRequire(
    new URL('../../apps/meet/package.json', import.meta.url)
  ).resolve('cf/package.json');
  assert.equal(JSON.parse(readFileSync(manifest)).version, '1.0.0');
  return manifest;
}

function reviewedCfModule(env) {
  assert.ok(
    !env.CF_BIN,
    'Meet Script API override requires repository-pinned cf'
  );
  const manifest = meetCfPackagePath();
  const path = realpathSync(
    join(dirname(manifest), 'dist', CF_SCRIPT_CONFLICT_MODULE)
  );
  reviewedScriptApiOverride(readFileSync(path, 'utf8'));
  return pathToFileURL(path).href;
}

export function publishMeetFrontend(
  { build, message, expectedVersion, recheckApproval },
  { run = execFileSync, env = process.env, log = console.error, sleep } = {}
) {
  assert.ok(
    build && message,
    'Meet upload requires Build Output and a source SHA'
  );
  if (expectedVersion) {
    assert.ok(
      VERSION_ID.test(expectedVersion),
      'invalid expected Meet version ID'
    );
  }
  const [command, prefix] = cfCommand(env, meetCfPackagePath);
  const preloadUrl = expectedVersion ? reviewedCfModule(env) : undefined;
  const childEnv = { ...env };
  delete childEnv.MEET_CF_SCRIPT_CONFLICT_MODULE;
  delete childEnv.MEET_SCRIPT_API_APPROVAL;
  const exec = (_command, args, options) =>
    run(command, [...prefix, ...args], options);

  const workerConfig = JSON.parse(
    readFileSync(
      join(build, '.cloudflare/output/v1/workers/default/worker.config.json')
    )
  );
  assert.equal(
    workerConfig.name,
    WORKER,
    'Build Output targets another Worker'
  );
  verifyVoidCfOutput(build);
  const live = capture(WORKER, { exec, env: childEnv, sleep });
  verifyMeetPreimage(live, workerConfig.env, expectedVersion, log);
  const inheritedSecrets = live.version.bindings
    .filter(({ type }) => type === 'secret_text')
    .map(({ name }) => name);
  assert.ok(
    inheritedSecrets.every(
      (name) =>
        !Object.hasOwn(workerConfig.env, name) ||
        workerConfig.env[name]?.type === 'secret'
    ),
    'Meet upload would replace a serving secret with another binding type'
  );

  const result = publish(
    { build, worker: WORKER, message },
    {
      env: childEnv,
      sleep,
      inheritedSecrets,
      beforeWrite: () => {
        const current = settledServing(WORKER, { exec, env: childEnv, sleep });
        assert.ok(
          current === live.versionId,
          'serving Meet version changed before upload'
        );
        if (preloadUrl) {
          recheckApproval?.();
          log(
            `Meet Script API conflict override for reviewed version ${expectedVersion}`
          );
        }
      },
      exec: (binary, args, options) => {
        if (args.slice(0, 3).join(' ') !== 'workers versions create')
          return exec(binary, args, options);
        const publishVersion =
          run === execFileSync ? captureCfPublication : run;
        if (!preloadUrl)
          return publishVersion(command, [...prefix, ...args], options);
        const preloadPath = fileURLToPath(
          new URL('./meet-frontend-release-override.mjs', import.meta.url)
        );
        return publishVersion(
          command,
          ['--import', preloadPath, ...prefix, ...args],
          {
            ...options,
            env: {
              ...options.env,
              CF_DELEGATION: '1',
              MEET_CF_SCRIPT_CONFLICT_MODULE: preloadUrl,
            },
          }
        );
      },
    }
  );
  assert.ok(
    result.previousVersionId === live.versionId,
    'Meet publication was verified against another serving version'
  );
  return result;
}

export function verifyPreparedApproval(token, prepared, current, options) {
  assert.ok(
    prepared &&
      Object.keys(prepared).length === Object.keys(current).length &&
      Object.entries(current).every(([key, value]) => prepared[key] === value),
    'Meet approval preflight tuple changed'
  );
  return verifyReleaseTuple(token, prepared, current, options);
}

function approvalTuple(build, source, version, expires) {
  assert.ok(VERSION_ID.test(version), 'Invalid serving Meet version');
  return {
    worker: WORKER,
    source,
    digest: buildOutputDigest(build),
    version,
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    expires,
  };
}

function checkPrepared(build, source, version) {
  const prepared = JSON.parse(process.env.MEET_APPROVAL_PREFLIGHT ?? 'null');
  return verifyPreparedApproval(
    process.env.MEET_SCRIPT_API_APPROVAL,
    prepared,
    approvalTuple(build, source, version, prepared?.expires)
  );
}

function inspectServing() {
  assert.ok(
    process.env.CLOUDFLARE_API_TOKEN,
    'Missing Meet Worker read credential'
  );
  const { versionId, version } = capture(WORKER);
  return {
    version: versionId,
    paidTierSecret: version.bindings.some(
      ({ name, type }) =>
        name === 'MEET_PAID_TIER_HOSTING_ENABLED' && type === 'secret_text'
    ),
  };
}

export function verifyLiveApproval(
  token,
  prepared,
  context,
  { readServing = settledServing, ...options } = {}
) {
  const serving = readServing(WORKER);
  const expected = verifyReleaseTuple(token, prepared, context, options);
  assert.ok(
    serving === expected,
    'Meet serving version changed after approval'
  );
}

export function verifyServingVersion(
  expectedVersion,
  { readServing = settledServing } = {}
) {
  assert.ok(
    VERSION_ID.test(expectedVersion ?? ''),
    'Invalid expected Meet serving version'
  );
  const serving = readServing(WORKER);
  assert.ok(
    serving === expectedVersion,
    'Meet serving version changed before deploy'
  );
  return serving;
}

export function preflightMeetFrontend(
  { build, source, expectedVersion },
  { run = execFileSync, env = process.env, log = console.error, sleep } = {}
) {
  assert.ok(
    build && /^[a-f0-9]{40}$/u.test(source ?? ''),
    'Meet preflight requires Build Output and a 40-hex source SHA'
  );
  const [command, prefix] = cfCommand(env, meetCfPackagePath);
  const childEnv = { ...env };
  delete childEnv.MEET_CF_SCRIPT_CONFLICT_MODULE;
  delete childEnv.MEET_SCRIPT_API_APPROVAL;
  const exec = (_command, args, options) =>
    run(command, [...prefix, ...args], options);

  const workerConfig = JSON.parse(
    readFileSync(
      join(build, '.cloudflare/output/v1/workers/default/worker.config.json')
    )
  );
  assert.equal(
    workerConfig.name,
    WORKER,
    'Build Output targets another Worker'
  );
  const live = capture(WORKER, { exec, env: childEnv, sleep });
  verifyMeetPreimage(live, workerConfig.env, expectedVersion, log);
  const inheritedSecrets = live.version.bindings
    .filter(({ type }) => type === 'secret_text')
    .map(({ name }) => name);
  assert.ok(
    inheritedSecrets.every(
      (name) =>
        !Object.hasOwn(workerConfig.env, name) ||
        workerConfig.env[name]?.type === 'secret'
    ),
    'Meet upload would replace a serving secret with another binding type'
  );
  if (env.MEET_SERVING_VERSION_FILE) {
    writeFileSync(env.MEET_SERVING_VERSION_FILE, `${live.versionId}\n`, {
      mode: 0o600,
    });
  }
  return { verified: true, version: live.versionId };
}

function main([phase, build, source, version]) {
  if (phase === 'inspect') return inspectServing();
  if (phase === 'verify-serving') {
    return { verified: true, version: verifyServingVersion(build) };
  }
  if (phase === 'preflight') {
    reviewedCfModule(process.env);
    return preflightMeetFrontend({
      build,
      source,
      expectedVersion: version,
    });
  }
  if (phase === 'verify-live') {
    verifyLiveApproval(
      process.env.MEET_SCRIPT_API_APPROVAL,
      JSON.parse(process.env.MEET_APPROVAL_PREFLIGHT ?? 'null'),
      {
        source: build,
        run: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
      }
    );
    return { verified: true };
  }
  if (phase === 'prepare') {
    const tuple = approvalTuple(
      build,
      source,
      version,
      Date.now() + MEET_APPROVAL_MAX_AGE_MS
    );
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `tuple=${JSON.stringify(tuple)}\n`
    );
    return tuple;
  }
  if (phase === 'verify') {
    checkPrepared(build, source, version);
    return { verified: true };
  }

  const uploadBuild = phase;
  const message = build;
  const expectedVersion = source || inspectServing().version;
  return publishMeetFrontend({
    build: uploadBuild,
    message,
    expectedVersion,
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
