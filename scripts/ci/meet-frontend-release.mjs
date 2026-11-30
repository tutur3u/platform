import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VERSION_ID } from './cf-build-output-publisher.mjs';
import {
  approvedOverride,
  buildOutputDigest,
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
} from './void-cf-publisher.mjs';
import { wave1CfPackagePath } from './wave1-cf-output.mjs';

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

function reviewedCfModule(env) {
  assert.ok(
    !env.CF_BIN,
    'Meet Script API override requires repository-pinned cf'
  );
  const manifest = wave1CfPackagePath();
  assert.equal(JSON.parse(readFileSync(manifest)).version, '1.0.0-beta.20');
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
  const [command, prefix] = cfCommand(env);
  const preloadUrl = expectedVersion ? reviewedCfModule(env) : undefined;
  const childEnv = { ...env };
  delete childEnv.MEET_CF_SCRIPT_CONFLICT_MODULE;
  delete childEnv.MEET_SCRIPT_API_APPROVAL;
  const exec = (_command, args, options) =>
    run(command, [...prefix, ...args], options);

  const workerConfig = JSON.parse(
    readFileSync(
      join(build, '.cloudflare/output/v0/workers/default/worker.config.json')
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
        if (
          !preloadUrl ||
          args.slice(0, 3).join(' ') !== 'workers versions create'
        ) {
          return exec(binary, args, options);
        }
        const preloadPath = fileURLToPath(
          new URL('./meet-frontend-release-override.mjs', import.meta.url)
        );
        return run(command, ['--import', preloadPath, ...prefix, ...args], {
          ...options,
          env: {
            ...options.env,
            CF_DELEGATION: '1',
            MEET_CF_SCRIPT_CONFLICT_MODULE: preloadUrl,
          },
        });
      },
    }
  );
  assert.ok(
    result.previousVersionId === live.versionId,
    'Meet publication was verified against another serving version'
  );
  return result;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [build, message] = process.argv.slice(2);
  try {
    const digest = buildOutputDigest(build);
    console.error(`Meet finalized Build Output SHA-256: ${digest}`);
    const checkApproval = () =>
      approvedOverride(process.env.MEET_SCRIPT_API_APPROVAL, {
        digest,
        source: message,
        run: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
      });
    const expectedVersion = checkApproval();
    const result = publishMeetFrontend({
      build,
      message,
      expectedVersion,
      recheckApproval: checkApproval,
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
