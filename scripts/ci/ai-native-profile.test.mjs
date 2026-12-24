import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { resolveAiNativeProfile } from '../../apps/ai/native-profile.ts';

test('AI profiles default to isolated staging and select production explicitly', () => {
  assert.equal(
    resolveAiNativeProfile(undefined).workerName,
    'tuturuuu-ai-vite-staging'
  );
  assert.equal(resolveAiNativeProfile('production').workerName, 'tuturuuu-ai');
  assert.throws(() => resolveAiNativeProfile('prod'), /Unknown/);
});

test('artifact identity follows the selected build profile and rejects typos', () => {
  for (const profile of ['staging', 'production']) {
    const output = JSON.parse(
      execFileSync(
        'python3',
        [
          '-c',
          `
import importlib.util, json
s = importlib.util.spec_from_file_location('ai', 'scripts/ci/ai-native-artifact.py')
m = importlib.util.module_from_spec(s)
s.loader.exec_module(m)
loaded = m.load()
print(json.dumps({'identity': loaded.IDENTITY, 'defaults': loaded.NORMALIZED_DEFAULTS}))
`,
        ],
        {
          env: { ...process.env, VITE_AI_NATIVE_PROFILE: profile },
          encoding: 'utf8',
        }
      )
    );
    const expectedWorker = resolveAiNativeProfile(profile).workerName;
    assert.equal(output.identity.name, expectedWorker);
    assert.deepEqual(output.identity.vars, {
      TUTURUUU_NOINDEX: '1',
      ABUSE_GUARD_FAMILIES: 'proxy',
      TUTURUUU_SERVICE_NAME: expectedWorker,
    });
    assert.deepEqual(output.defaults.services, [
      {
        binding: 'ABUSE_GUARD',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
    ]);
  }
});

test('cutover builds package both profiles and exercise the emitted runtime', () => {
  const workflow = readFileSync('.github/workflows/ai-cloudflare.yaml', 'utf8');
  assert.match(workflow, /profile: \[staging, production\]/);
  assert.match(workflow, /vars\[format\('\{0\}_SUPABASE_URL'/);
  assert.match(workflow, /ai-cutover-/);
  assert.match(workflow, /ai-native-artifact.py pack/);
  const parsed = JSON.parse(
    execFileSync(
      'bun',
      [
        '-e',
        `console.log(JSON.stringify(Bun.YAML.parse(await Bun.file('.github/workflows/ai-cloudflare.yaml').text())))`,
      ],
      { encoding: 'utf8' }
    )
  );
  const runtime = parsed.jobs['cutover-build'].steps.find(
    (step) => step.run === 'bun run test:runtime'
  );
  assert.equal(runtime?.['working-directory'], 'apps/ai');
  assert.equal(runtime?.env.CI, 'true');
  assert.equal(runtime?.env.CI_SOURCE_SHA, '$' + '{{ env.SOURCE_SHA }}');
  for (const fixture of [
    'apps/ai/cloudflare/native-built-worker.runtime.mjs',
    'apps/ai/cloudflare/runtime-fixture.mjs',
  ]) {
    const source = readFileSync(fixture, 'utf8');
    assert.match(source, /TUTURUUU_APP_COORDINATION_SECRET:/);
    assert.match(source, /SUPABASE_SECRET_KEY:/);
  }
});

test('startup refuses missing secrets, development keys and non-production mode', () => {
  const config = readFileSync('apps/ai/vite.config.mts', 'utf8');
  const guard = config
    .match(/code: `([\s\S]*?)\$\{code\}`/)[1]
    .replace(
      /import \{ env as nativeStartupEnv \} from 'cloudflare:workers';/,
      ''
    );
  const valid = {
    TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-coordination-key',
    SUPABASE_SECRET_KEY: 'synthetic-service-key',
  };
  const execute = (env, mode = 'production') =>
    runInNewContext(guard, {
      nativeStartupEnv: env,
      process: { env: { NODE_ENV: mode } },
    });
  assert.doesNotThrow(() => execute(valid));
  for (const name of Object.keys(valid)) {
    const missing = { ...valid };
    delete missing[name];
    assert.throws(() => execute(missing), new RegExp(name));
    assert.throws(
      () =>
        execute({
          ...valid,
          [name]: '  tuturuuu-local-development-app-coordination-secret  ',
        }),
      /unsafe required secret/
    );
  }
  assert.throws(
    () => execute(valid, 'development'),
    /requires NODE_ENV=production/
  );
  assert.throws(
    () =>
      execute({
        ...valid,
        APP_COORDINATION_TOKEN_SECRET:
          'tuturuuu-local-development-app-coordination-secret',
      }),
    /Development signing secret/
  );
  const workflow = readFileSync('.github/workflows/ai-cloudflare.yaml', 'utf8');
  assert.doesNotMatch(workflow, /secrets\./);
  assert.match(workflow, /ai-cutover-smoke.mjs/);
  assert.match(workflow, /native-emitted-config-receipt.mjs/);
});

test('startup transform matches a checkout path containing spaces and percent-encoded characters', () => {
  const config = readFileSync('apps/ai/vite.config.mts', 'utf8');
  const body = config.match(/handler\(code, id\) \{([\s\S]*?)\n {8}\},/)[1];
  // Vite only calls the handler for ids that pass this filter.
  const filter = runInNewContext(
    config.match(/filter: \{ id: (\/\\\/cloudflare.*\/u) \}/)[1]
  );
  const checkout = '/tmp/native checkout #fixture/apps/ai';
  const url = pathToFileURL(`${checkout}/vite.config.mts`).href;
  const transform = runInNewContext(
    `(function(code, id) {${body.replaceAll('import.meta.url', JSON.stringify(url))}})`,
    { fileURLToPath, URL }
  );
  const output = transform(
    'export default {};',
    `${checkout}/cloudflare/worker.ts?worker`
  );
  assert.match(output?.code ?? '', /nativeStartupEnv/);
  assert.ok(filter.test(`${checkout}/cloudflare/worker.ts`));
  assert.ok(filter.test(`${checkout}/cloudflare/worker.ts?worker`));
  assert.equal(
    transform('export default {};', '/another/worker.ts'),
    undefined
  );
});

test('provider startup log contains only the provider name and no secret values', () => {
  const config = readFileSync('apps/ai/vite.config.mts', 'utf8');
  const guard = config
    .match(/code: `([\s\S]*?)\$\{code\}`/)[1]
    .replace(
      /import \{ env as nativeStartupEnv \} from 'cloudflare:workers';/,
      ''
    );
  const required = {
    TUTURUUU_APP_COORDINATION_SECRET: 'fixture-signing-secret-do-not-log',
    SUPABASE_SECRET_KEY: 'fixture-service-secret-do-not-log',
  };
  const cases = [
    [
      { GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-google-primary-secret' },
      'google',
    ],
    [
      { GOOGLE_API_KEY: 'fixture-google-alias-secret\nprivate-value' },
      'google',
    ],
    [{ AI_GATEWAY_API_KEY: 'fixture-gateway-secret' }, 'gateway'],
    [{ VERCEL_OIDC_TOKEN: 'fixture-oidc-secret' }, 'gateway'],
    [
      {
        GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-google-first-secret',
        AI_GATEWAY_API_KEY: 'fixture-gateway-second-secret',
      },
      'google',
    ],
    [{}, 'unconfigured'],
  ];
  for (const [provider, expected] of cases) {
    const env = { ...required, ...provider };
    const lines = [];
    runInNewContext(guard, {
      nativeStartupEnv: env,
      process: { env: { NODE_ENV: 'production' } },
      console: { info: (...args) => lines.push(args) },
    });
    assert.deepEqual(lines, [[`ai provider: ${expected}`]]);
    const output = lines.flat().join('\n');
    for (const [name, value] of Object.entries(env)) {
      assert.equal(
        output.includes(value),
        false,
        `Secret value leaked for ${name}`
      );
    }
  }
});
