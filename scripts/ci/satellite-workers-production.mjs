import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireAppReleaseCi } from './independent-release-ci.mjs';
import { executeGatedPublisher } from './satellite-upload-gate.mjs';
import { publish, restore } from './serving-workers.mjs';

const SHA = /^[0-9a-f]{40}$/u;

const apps = {
  chat: ['chat-cutover', 'chat-cutover.tar.gz', false],
  cms: ['cms-cutover-production', 'cms-native.tar.gz', false],
  forms: ['forms-cutover', 'forms-native-production.tar.gz', false],
  pay: ['pay-cutover-production', 'pay-production-artifact.tar.gz', true],
  inventory: ['inventory-cutover', 'inventory-native-production.tar.gz', false],
};

export function satelliteConfig(app) {
  assert.ok(
    Object.hasOwn(apps, app),
    'No hosted satellite publisher for this app'
  );
  const [artifactPrefix, archive, profile] = apps[app];
  return {
    worker: `tuturuuu-${app}`,
    archive,
    artifact: (sha) => `${artifactPrefix}-${sha}`,
    origins: [`https://${app}.tuturuuu.com`],
    probes: [''],
    restore: {
      script: `scripts/ci/${app}-native-artifact.py`,
      profile,
      env: (sha) => ({
        [`${app.toUpperCase()}_SOURCE_SHA`]: sha,
        CUTOVER_ARTIFACT_PROFILE: 'production',
        [`VITE_${app.toUpperCase()}_NATIVE_PROFILE`]: 'production',
      }),
    },
  };
}

export function admittedSource(env) {
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  const independent = env.INDEPENDENT_RELEASE === 'true';
  assert.equal(
    env.GITHUB_REF,
    independent ? 'refs/heads/main' : 'refs/heads/production'
  );
  assert.ok(
    independent ? !env.EXPECTED_SHA : !env.SOURCE_SHA,
    'Choose one release source'
  );
  const sha = independent ? env.SOURCE_SHA : env.EXPECTED_SHA;
  assert.match(sha ?? '', SHA);
  assert.equal(env.GITHUB_SHA, sha, 'Release pin differs from dispatch');
  return sha;
}

export async function checkCurrentProduction(env, fetcher = fetch) {
  const sha = admittedSource(env);
  assert.ok(env.GITHUB_TOKEN, 'GitHub read token is required');
  const branch = env.INDEPENDENT_RELEASE === 'true' ? 'main' : 'production';
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  const response = await fetcher(
    `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/git/ref/heads/${branch}`,
    {
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}` },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    }
  );
  assert.ok(response.ok, 'Cannot read the current production ref');
  const { ref, object } = await response.json();
  assert.equal(ref, `refs/heads/${branch}`);
  assert.equal(
    object?.sha,
    sha,
    branch === 'main'
      ? 'Main advanced after dispatch'
      : 'Production advanced after dispatch'
  );
}

export function assertOutputIdentity(output, config, sha) {
  assert.equal(
    output.worker,
    config.worker,
    'Build Output targets another Worker'
  );
  assert.equal(
    output.sourceWorker,
    config.worker,
    'Emitted config targets another Worker'
  );
  assert.equal(output.sourceSha, sha, 'Build Output is from another source');
}

async function archiveDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function gitAncestor(ancestor, descendant) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

async function fence(
  env,
  { intent, recovery = false, fetcher = fetch, checkLease = execFileSync } = {}
) {
  assert.equal(
    env.SATELLITE_TOKEN_SCOPE,
    env.APP,
    'The app token scope is not confirmed'
  );
  assert.equal(
    env.DEPLOY_COORDINATOR_MODE,
    'enforce',
    'A live stop fence is required'
  );
  assert.equal(
    env.SERVING_WORKERS_PUBLICATION,
    'enabled',
    'Satellite publication is disabled'
  );
  if (recovery) admittedSource(env);
  else await checkCurrentProduction(env, fetcher);
  const coordinatorEnv = { ...env };
  delete coordinatorEnv.CLOUDFLARE_API_TOKEN;
  checkLease(
    process.execPath,
    ['scripts/ci/deploy-coordinator-client.mjs', 'check'],
    {
      env: {
        ...coordinatorEnv,
        DC_SATELLITE_WRITE: intent ? JSON.stringify(intent) : '',
      },
      stdio: 'inherit',
      timeout: 30_000,
    }
  );
}

export function satelliteReleaseFences(env, dependencies = {}) {
  return {
    checkAdmission: (intent) => fence(env, { ...dependencies, intent }),
    checkRecovery: (intent) =>
      fence(env, { ...dependencies, intent, recovery: true }),
  };
}

async function main(mode, env) {
  const app = env.APP;
  const sha = admittedSource(env);
  if (mode === 'fence') return fence(env);
  if (mode === 'plan') {
    await checkCurrentProduction(env);
    const selected = app === 'all' ? Object.keys(apps) : [app];
    selected.forEach(satelliteConfig);
    if (env.INDEPENDENT_RELEASE === 'true') {
      assert.equal(
        selected.length,
        1,
        'Independent release requires one satellite'
      );
      requireAppReleaseCi({ appDir: `apps/${app}`, source: sha });
    }
    appendFileSync(env.GITHUB_OUTPUT, `apps=${JSON.stringify(selected)}\n`);

    return;
  }
  const config = satelliteConfig(app);
  if (mode === 'artifact') {
    appendFileSync(env.GITHUB_OUTPUT, `artifact=${config.artifact(sha)}\n`);
    return;
  }
  const artifactDir = join(env.RUNNER_TEMP, 'satellite-artifact');
  const outDir = join(env.RUNNER_TEMP, 'satellite-cf');
  if (mode === 'restore') {
    restore(app, sha, artifactDir, outDir, undefined, config);
    return;
  }
  assert.equal(mode, 'publish');
  const artifactSha = JSON.parse(
    readFileSync(join(outDir, 'void-cf-receipt.json'), 'utf8')
  );
  assertOutputIdentity(artifactSha, config, sha);
  const digest = await archiveDigest(join(artifactDir, config.archive));
  const { productionPublicationHold } =
    await import('./production-publication-policy.ts');
  await publish(app, sha, outDir, {
    config,
    env,
    requireMatchingOrigin: true,
    hold: productionPublicationHold(`${app}-cloudflare.yaml`),
    ...satelliteReleaseFences(env),
    uploadGate: async (
      args,
      { before, serving, record, fence: check, verifyDeployment }
    ) => {
      const stdout = await executeGatedPublisher(
        process.execPath,
        ['scripts/ci/void-cf-publisher.mjs', ...args],
        env,
        {
          account: env.CLOUDFLARE_ACCOUNT_ID,
          worker: config.worker,
          token: env.CLOUDFLARE_API_TOKEN,
          verifyDeployment,
          revalidate: () => check(),
          reserve: async (operation) => {
            const intent = {
              operation,
              requestId: randomUUID(),
              baselineVersion: serving,
              expectedDeployment: before.id,
            };
            record('pending-write', intent);
            await check(intent);
          },
        }
      );
      return JSON.parse(stdout.trim().split('\n').at(-1));
    },
    guardPublisherWrites: true,
    receiptPath: join(env.RUNNER_TEMP, `${app}-serving-publication.json`),
    artifact: { name: config.artifact(sha), sha256: digest },
    run: { id: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT },
    isAncestor: gitAncestor,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv[2], process.env);
}
