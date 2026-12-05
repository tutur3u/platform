const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { basename, resolve } = require('node:path');
const test = require('node:test');
const {
  LEGACY_CONFIG_PREFIX,
  WORKER_CONFIG_PATH,
} = require('./worker-config-path.cjs');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const ROOT = resolve(__dirname, '../..');
const LOCAL_AUTH_SETTING = /\b(?:AUTH_INTERNAL_ORIGIN|TUTURUUU_E2E_LOCAL)\b/u;
const gitPaths = (args) =>
  execFileSync('git', ['-C', ROOT, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);

const tracked = gitPaths(['ls-files', '-z']);

function assertNoLocalAuthSettings(paths) {
  assert.ok(paths.length > 0, 'expected tracked configuration files');
  for (const path of paths) {
    const source = readFileSync(resolve(ROOT, path), 'utf8');
    assert.ok(
      !LOCAL_AUTH_SETTING.test(source),
      `${path}: local Tasks E2E setting`
    );
  }
}

test('keeps local Tasks auth settings out of Turbo configuration', () => {
  assertNoLocalAuthSettings(
    tracked.filter((path) => /(^|\/)turbo\.jsonc?$/u.test(path))
  );
});

const workerConfigs = tracked.filter((path) => WORKER_CONFIG_PATH.test(path));
const isLegacyConfig = (path) =>
  basename(path).startsWith(LEGACY_CONFIG_PREFIX);

test('keeps local auth settings out of legacy Worker configuration', () => {
  assertNoLocalAuthSettings(workerConfigs.filter(isLegacyConfig));
});

test('keeps local auth settings out of Void and Cloudflare configuration', () => {
  assertNoLocalAuthSettings(
    workerConfigs.filter((path) => !isLegacyConfig(path))
  );
});

test('keeps local Tasks auth settings out of OpenNext configuration', () => {
  const pattern = /(^|\/)open-?next\.config\.[cm]?[jt]s$/u;
  assertNoLocalAuthSettings(tracked.filter((path) => pattern.test(path)));
});

test('keeps local Tasks auth settings out of env schemas', () => {
  const named = tracked.filter(
    (path) =>
      /^(?:apps|packages)\//u.test(path) &&
      /(?:^|[/.-])(?:env|environment)(?:[./-]|$)/u.test(path) &&
      /\.(?:[cm]?[jt]sx?|jsonc?|toml|ya?ml|example)$/u.test(path) &&
      !/\.(?:test|spec)\./u.test(path)
  );
  const declared = gitPaths([
    'grep',
    '-ilzE',
    '(^|[^_[:alnum:]])(createEnv|envSchema|environmentSchema)([^_[:alnum:]]|$)',
    '--',
    'apps',
    'packages',
    ':!*.test.*',
    ':!*.spec.*',
  ]);
  assertNoLocalAuthSettings([...new Set([...named, ...declared])]);
});

test('keeps local Tasks auth settings out of GitHub workflow env blocks', () => {
  const workflows = readAllWorkflows(undefined, { raw: true });
  assert.ok(Object.keys(workflows).length > 0, 'expected GitHub workflows');
  for (const [path, workflow] of Object.entries(workflows)) {
    const envBlocks = [workflow.env];
    for (const job of Object.values(workflow.jobs ?? {})) {
      envBlocks.push(job.env, ...(job.steps ?? []).map((step) => step.env));
    }
    assert.ok(
      !LOCAL_AUTH_SETTING.test(JSON.stringify(envBlocks)),
      `${path}: local Tasks E2E setting in workflow env`
    );
  }
});
