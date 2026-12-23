import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCfVersionId, VERSION_ID } from './cf-build-output-publisher.mjs';
import { redact } from './production-migration-only.mjs';
import { allowedNewBinding } from './strict-binding-allowance.mjs';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import { readRegularFileSync } from '../safe-fs.js';
import { assertBuildOutputAccount } from './cf-build-output-account.mjs';
import {
  captureCfPublication,
  cfVersionListArgs,
  confirmCfVersion,
} from './cf-publication-command.mjs';
import { wave1CfPackagePath } from './wave1-cf-output.mjs';
import { assertScriptObservability } from './wave1-native-profile.mjs';

// Publishes cf Build Output from `void-cf-output.mjs` as a version with no
// traffic, proves the uploaded bindings, then moves traffic only when the
// serving version is still the one captured. Every step uses the cf CLI.

const BINDING_TYPES = {
  text: 'plain_text',
  json: 'json',
  secret: 'secret_text',
  assets: 'assets',
  worker: 'service',
  'rate-limit': 'ratelimit',
  r2: 'r2_bucket',
  kv: 'kv_namespace',
  d1: 'd1',
  images: 'images',
  'analytics-engine-dataset': 'analytics_engine',
  'durable-object': 'durable_object_namespace',
  'unsafe:durable_object_namespace': 'durable_object_namespace',
  'unsafe:version_metadata': 'version_metadata',
};

/**
 * The cf CLI the Build Output suppliers come from (Calendar's pinned
 * installation), unless `CF_BIN` names another binary.
 */
export function cfCommand(env = process.env, packagePath = wave1CfPackagePath) {
  if (env.CF_BIN) return [env.CF_BIN, []];
  const bin = join(dirname(packagePath()), 'bin', 'cf');
  assert.ok(existsSync(bin), `cf CLI missing at ${bin}`);
  return [process.execPath, [bin]];
}

const CF_OUTPUT_TAIL = 4096;

/**
 * A failed cf call as an error carrying cf's own diagnostics: the exit
 * status plus the redacted tails of stderr and stdout (cf reports many API
 * errors on stdout only). Credential-named environment values are removed
 * before the tail is cut, so no secret survives a split at the boundary.
 */
export function cfFailure(args, error, env = process.env) {
  const clean = (text) => redact(text, [env]);
  const tail = (text) => {
    const safe = clean(text).trimEnd();
    return safe.length > CF_OUTPUT_TAIL
      ? `…${safe.slice(-CF_OUTPUT_TAIL)}`
      : safe;
  };
  const stderr = tail(error?.stderr ?? '');
  const stdout = tail(error?.stdout ?? '');
  const exit =
    error?.status ?? error?.signal ?? error?.code ?? 'unknown status';
  const command = args.filter((arg) => !arg.startsWith('-')).slice(0, 3);
  const lines = [`cf ${command.join(' ')} failed (${exit})`];
  if (stderr) lines.push('--- cf stderr ---', stderr);
  if (stdout) lines.push('--- cf stdout ---', stdout);
  if (!stderr && !stdout && error?.message)
    lines.push(tail(String(error.message)));
  return Object.assign(new Error(lines.join('\n')), {
    status: error?.status,
    stderr,
    stdout,
  });
}

/**
 * Per-call cf timeout. A caller that caps the whole publisher subprocess sets
 * VOID_CF_CALL_TIMEOUT_MS below its cap, so no single cf call can outlast it.
 */
export function cfCallTimeout(env = process.env) {
  const raw = env.VOID_CF_CALL_TIMEOUT_MS;
  const value = Math.floor(Number(raw));
  if (raw === undefined || raw === '' || !Number.isFinite(value)) return 600000;
  return Math.min(600000, Math.max(1, value));
}

function cf(
  args,
  { cwd, exec = execFileSync, env = process.env, publication = false } = {}
) {
  const [command, prefix] = exec === execFileSync ? cfCommand(env) : ['cf', []];
  try {
    const execute =
      publication && exec === execFileSync ? captureCfPublication : exec;
    return execute(command, [...prefix, ...args], {
      cwd,
      env: { ...env, CF_SEND_TELEMETRY: 'false' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
      timeout: cfCallTimeout(env),
    });
  } catch (error) {
    throw cfFailure(args, error, env);
  }
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** The single version serving 100% of traffic, or an error. */
export function servingVersion(deployments) {
  const latest = [...(deployments.deployments ?? [])].sort((a, b) =>
    String(b.created_on).localeCompare(String(a.created_on))
  )[0];
  assert.ok(latest, 'Worker has no deployment');
  assert.equal(latest.versions.length, 1, 'traffic is split across versions');
  assert.equal(latest.versions[0].percentage, 100);
  return latest.versions[0].version_id;
}

const pause = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * A just-created version can read back as 404 until the Workers API
 * propagates it; retry a bounded number of times before failing.
 */
export function readBack(read, { sleep = pause, attempts = 8 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return read();
    } catch (error) {
      const text = `${error?.stderr ?? ''}${error?.stdout ?? ''}${error?.message ?? ''}`;
      if (attempt >= attempts || !/404|10007/u.test(text)) throw error;
      sleep(attempt * 5000);
    }
  }
}

/**
 * Deployment reads lag writes by several seconds, so a single read can be
 * stale. Trust the serving version only after `confirmations` identical
 * reads spaced `spacing` ms apart (and, with `target`, once it is the target).
 */
export function settledServing(worker, deps = {}, { target } = {}) {
  const {
    sleep = pause,
    confirmations = 3,
    spacing = 5000,
    attempts = 15,
  } = deps;
  let last;
  let streak = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const current = servingVersion(
      JSON.parse(
        cf(['workers', 'deployments', 'list', '--worker', worker], deps)
      )
    );
    streak = current === last ? streak + 1 : 1;
    last = current;
    if (streak >= confirmations && (!target || current === target))
      return current;
    if (attempt < attempts) sleep(spacing);
  }
  throw new Error(
    target
      ? `serving version did not settle on ${target} (last ${last})`
      : 'serving version did not settle'
  );
}

/** The served commitHash; throws an error carrying the HTTP `status`. */
function defaultFetchBuild(url) {
  const output = execFileSync(
    'curl',
    [
      '--silent',
      '--show-error',
      '--max-time',
      '10',
      '--write-out',
      '\n%{http_code}',
      url,
    ],
    { encoding: 'utf8', timeout: 30000 }
  );
  const at = output.lastIndexOf('\n');
  const status = Number(output.slice(at + 1));
  if (status < 200 || status > 299)
    throw Object.assign(new Error(`HTTP ${status} from ${url}`), { status });
  return JSON.parse(output.slice(0, at)).commitHash;
}

/**
 * The served identity before a traffic move. With `expectAbsent` (a newly
 * mounted path) the endpoint must answer 404, recorded as `absent`.
 */
export function servedBaseline(url, { expectAbsent = false } = {}, deps = {}) {
  const fetchBuild = deps.fetchBuild ?? defaultFetchBuild;
  if (!expectAbsent) return fetchBuild(url);
  try {
    const served = fetchBuild(url);
    throw Object.assign(new Error(`${url} already serves ${served}`), {
      present: true,
    });
  } catch (error) {
    if (error?.status === 404) return 'absent';
    throw error;
  }
}

/** Poll a public build-info endpoint until it reports `expected`. */
export function awaitServedBuild(url, expected, deps = {}) {
  const { fetchBuild = defaultFetchBuild, sleep = pause } = deps;
  let streak = 0;
  let seen;
  // At most 12 tries of up to 10 s plus 5 s pauses (about three minutes).
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    try {
      seen = fetchBuild(url);
    } catch (error) {
      seen = `error: ${error instanceof Error ? error.message : error}`;
    }
    streak = seen === expected ? streak + 1 : 0;
    if (streak >= 3) return seen;
    sleep(5000);
  }
  throw new Error(`${url} did not serve ${expected} (last ${seen})`);
}

/** One version's detail as cf reports it (bindings at the top level). */
export function versionDetail(worker, versionId, deps = {}) {
  return JSON.parse(
    cf(['workers', 'versions', 'get', versionId, '--worker-id', worker], deps)
  );
}

export function capture(worker, deps = {}) {
  const versionId = settledServing(worker, deps);
  const version = versionDetail(worker, versionId, deps);
  return { worker, versionId, version };
}

/** Check one uploaded binding against the emitted Build Output binding. */
function bindingMatches(name, expected, actual) {
  const problems = [];
  const want = BINDING_TYPES[expected.type];
  if (!want) return [`${name}: unsupported emitted type ${expected.type}`];
  if (actual?.type !== want)
    return [`${name}: expected ${want}, got ${actual?.type ?? 'missing'}`];
  const same = (field, value) => {
    if ((actual[field] ?? undefined) !== (value ?? undefined))
      problems.push(`${name}: ${field} differs`);
  };
  if (expected.type === 'text') same('text', expected.value);
  if (expected.type === 'worker') {
    same('service', expected.worker);
    same('entrypoint', expected.exportName);
  }
  if (expected.type === 'rate-limit') {
    same('namespace_id', expected.namespace);
    for (const field of ['limit', 'period']) {
      if (actual.simple?.[field] !== expected.simple[field])
        problems.push(`${name}: rate-limit ${field} differs`);
    }
  }
  if (expected.type === 'r2') same('bucket_name', expected.name);
  if (expected.type === 'kv') same('namespace_id', expected.id);
  if (expected.type === 'd1') same('id', expected.id);
  if (expected.type === 'analytics-engine-dataset')
    same('dataset', expected.name);
  if (expected.type === 'unsafe:durable_object_namespace') {
    same('class_name', expected.class_name);
    same('script_name', undefined);
  }
  if (expected.type === 'durable-object') {
    same('class_name', expected.exportName);
    same('script_name', expected.worker);
  }
  return problems;
}

/**
 * Prove the uploaded version: every emitted binding exists with its emitted
 * shape, nothing extra appeared, Durable Object namespaces and the migration
 * tag are the serving version's, and `strict` additionally requires the
 * serving version's bindings except the declared variable overrides, and
 * admits only reviewed additions, inherited secrets and the version stamp.
 */
export function verifyVersion({
  workerConfig,
  receipt,
  uploaded,
  live,
  strict,
  inheritedSecrets = [],
}) {
  const problems = [];
  // Versions inherit secrets from the latest version, which can be newer
  // than the serving one; callers name those secrets, and each must arrive.
  const latestSecrets = new Set(inheritedSecrets);
  // Workspace may inherit this secret from the latest version, which can differ
  // from serving. Its production build pins the origin itself, so none is fine;
  // one must be a production secret that no emitted variable overrides.
  if (strict && receipt.worker === 'tuturuuu-workspace') {
    const name = 'INTERNAL_WEB_API_ORIGIN';
    const matches = uploaded.bindings.filter((b) => b.name === name);
    if (
      Object.hasOwn(workerConfig.env, name) ||
      receipt.varOverrides.includes(name) ||
      matches.length > 1 ||
      matches.some(
        ({ type, environment }) =>
          type !== 'secret_text' ||
          (environment != null && environment !== 'production')
      )
    )
      problems.push(`${name}: expected at most one inherited Workspace secret`);
    else if (matches.length === 1) latestSecrets.add(name);
  }
  for (const name of latestSecrets)
    if (
      !Object.hasOwn(workerConfig.env, name) &&
      uploaded.bindings.find((binding) => binding.name === name)?.type !==
        'secret_text'
    )
      problems.push(`${name}: inherited secret missing from upload`);
  const byName = new Map(uploaded.bindings.map((b) => [b.name, b]));
  const liveByName = new Map(live.bindings.map((b) => [b.name, b]));
  for (const [name, expected] of Object.entries(workerConfig.env))
    problems.push(...bindingMatches(name, expected, byName.get(name)));
  for (const [name, binding] of byName) {
    if (Object.hasOwn(workerConfig.env, name)) continue;
    // Versions inherit every secret already bound on the Worker.
    const inherited =
      binding.type === 'secret_text' &&
      (liveByName.get(name)?.type === 'secret_text' || latestSecrets.has(name));
    if (!inherited) problems.push(`${name}: unexpected uploaded binding`);
  }
  for (const [name, binding] of byName) {
    if (binding.type !== 'durable_object_namespace' || binding.script_name)
      continue;
    const before = liveByName.get(name);
    if (
      typeof binding.namespace_id !== 'string' ||
      !binding.namespace_id ||
      before?.namespace_id !== binding.namespace_id
    )
      problems.push(`${name}: Durable Object namespace changed`);
  }
  const settings = [
    ['compatibility_date', workerConfig.compatibilityDate],
    [
      'compatibility_flags',
      [...(workerConfig.compatibilityFlags ?? [])].sort(),
    ],
    ['placement', workerConfig.placement],
    ['main_module', workerConfig.manifest?.mainModule],
  ];
  for (const [field, expected] of settings) {
    const actual =
      field === 'compatibility_flags'
        ? [...(uploaded.compatibility_flags ?? [])].sort()
        : uploaded[field];
    if (
      expected !== undefined &&
      JSON.stringify(actual ?? null) !== JSON.stringify(expected)
    )
      problems.push(`${field} differs from the emitted output`);
  }
  if ((live.migration_tag ?? null) !== (receipt.migrationTag ?? null))
    problems.push('migration tag differs from the serving version');
  if ((uploaded.migration_tag ?? null) !== (live.migration_tag ?? null))
    problems.push('uploaded migration tag differs from the serving version');
  if (strict) {
    const overrides = new Set(receipt.varOverrides);
    // Durable Object namespaces have their own continuity check above; every
    // other namespace (rate limits, KV) must stay the serving version's, or
    // the candidate would silently switch to separate state.
    const shape = ({ namespace_id, environment, ...rest }) =>
      JSON.stringify(
        rest.type === 'durable_object_namespace'
          ? rest
          : { ...rest, namespace_id }
      );
    for (const [name, before] of liveByName) {
      if (overrides.has(name)) continue;
      const after = byName.get(name);
      if (!after || shape(after) !== shape(before))
        problems.push(`${name}: differs from the serving version`);
    }
    // The build stamp's version metadata binding is new on the first
    // stamped version and carries no configuration.
    const stampBinding = receipt.buildStamp?.binding;
    for (const name of byName.keys())
      if (
        !liveByName.has(name) &&
        !overrides.has(name) &&
        !(
          name === stampBinding && byName.get(name).type === 'version_metadata'
        ) &&
        !(latestSecrets.has(name) && byName.get(name).type === 'secret_text') &&
        !allowedNewBinding(receipt.worker, byName.get(name))
      )
        problems.push(`${name}: absent from the serving version`);
  }
  return problems;
}

/** The serving version's plain variables a strict upload would lose or change. */
export function changedVariables({ workerConfig, receipt, live }) {
  return live.bindings
    .filter(({ name, type, text }) => {
      if (type !== 'plain_text' || receipt.varOverrides.includes(name))
        return false;
      const want = Object.hasOwn(workerConfig.env, name)
        ? workerConfig.env[name]
        : undefined;
      return want?.type !== 'text' || want.value !== text;
    })
    .map(({ name }) => name);
}

export function verifyVoidCfOutput(build) {
  const receipt = JSON.parse(
    readRegularFileSync(join(build, 'void-cf-receipt.json'), {
      encoding: 'utf8',
    })
  );
  assert.ok(
    receipt.treeSha256 === buildOutputTreeDigest(build),
    'Converted Build Output differs from its seal'
  );
  return receipt;
}

export function publish(
  { build, worker, message, strict = false, secretsFile },
  deps = {}
) {
  assertBuildOutputAccount(
    build,
    (deps.env ?? process.env).CLOUDFLARE_ACCOUNT_ID
  );
  const receipt = verifyVoidCfOutput(build);
  assert.equal(receipt.worker, worker, 'Build Output names another Worker');
  const workerConfig = readJson(
    join(build, '.cloudflare/output/v1/workers/default/worker.config.json')
  );
  const live = capture(worker, deps);
  // Versioned uploads cannot apply tag migrations; refuse before uploading.
  assert.equal(
    live.version.migration_tag ?? null,
    receipt.migrationTag ?? null,
    'pending Durable Object migration: versioned publication cannot apply it'
  );
  // verifyVersion refuses these too, but only once the upload exists, and a
  // rejected upload stays the Worker's newest version.
  const changed = strict
    ? changedVariables({ workerConfig, receipt, live: live.version })
    : [];
  assert.equal(
    changed.length,
    0,
    `refusing before the upload: ${changed} differ from the serving version`
  );
  deps.beforeWrite?.();
  const output = cf(
    [
      'workers',
      'versions',
      'create',
      '--prebuilt',
      '--mode',
      'production',
      '--message',
      message,
      ...(secretsFile ? ['--secrets-file', resolve(secretsFile)] : []),
    ],
    { ...deps, cwd: build, publication: true }
  );
  const versionId = confirmCfVersion(parseCfVersionId(output), () =>
    cf(cfVersionListArgs(worker), deps)
  );
  assert.notEqual(versionId, live.versionId, 'cf returned the serving version');
  // Let the caller record the uploaded version before its readback can fail.
  deps.onUploaded?.(versionId);
  const uploaded = JSON.parse(
    readBack(
      () =>
        cf(
          ['workers', 'versions', 'get', versionId, '--worker-id', worker],
          deps
        ),
      deps
    )
  );
  const problems = verifyVersion({
    workerConfig,
    receipt,
    uploaded,
    live: live.version,
    strict,
    inheritedSecrets: deps.inheritedSecrets,
  });
  assert.deepEqual(problems, [], `uploaded version rejected: ${problems}`);
  return { worker, versionId, previousVersionId: live.versionId, strict };
}

function prepareObservabilityCheck(
  worker,
  expectation,
  { env = process.env, fetchImpl = fetch }
) {
  const expected = JSON.parse(expectation);
  const rate = expected?.head_sampling_rate;
  assert.ok(
    typeof expected?.enabled === 'boolean' &&
      Number.isFinite(rate) &&
      rate >= 0 &&
      rate <= 1,
    '--expect-observability requires a boolean enabled and head_sampling_rate from 0 to 1'
  );
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = env;
  assert.match(
    account ?? '',
    /^[a-f0-9]{32}$/u,
    'Cloudflare account required for observability readback'
  );
  assert.ok(token, 'Cloudflare API token required for observability readback');
  return async () => {
    const url = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${encodeURIComponent(worker)}/script-settings`;
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    assert.ok(
      response.ok,
      `${worker} script-settings readback failed (HTTP ${response.status})`
    );
    assertScriptObservability(worker, expected, await response.json());
  };
}

export function assign(
  {
    worker,
    version,
    expectCurrent,
    expectObservability,
    buildInfoUrl,
    expectBuild,
    expectBeforeAbsent = false,
  },
  deps = {}
) {
  assert.ok(VERSION_ID.test(version), 'invalid version id');
  assert.ok(!buildInfoUrl === !expectBuild, 'build-info URL needs a build');
  const checkObservability =
    expectObservability === undefined
      ? undefined
      : prepareObservabilityCheck(worker, expectObservability, deps);
  const before = settledServing(worker, deps);
  if (expectCurrent)
    assert.equal(before, expectCurrent, 'serving version moved since capture');
  // Recorded for the receipt; re-publishing the same build serves the same
  // identity before and after, so only the post-move identity is enforced.
  assert.ok(!expectBeforeAbsent || buildInfoUrl, 'absent baseline needs a URL');
  const servedBefore = buildInfoUrl
    ? servedBaseline(buildInfoUrl, { expectAbsent: expectBeforeAbsent }, deps)
    : undefined;
  deps.beforeWrite?.();
  cf(
    [
      'workers',
      'deployments',
      'create',
      '--worker',
      worker,
      '--strategy',
      'percentage',
      '--versions',
      JSON.stringify([{ version_id: version, percentage: 100 }]),
    ],
    deps
  );
  const after = settledServing(worker, deps, { target: version });
  const servedAfter = buildInfoUrl
    ? awaitServedBuild(buildInfoUrl, expectBuild, deps)
    : undefined;
  const receipt = {
    worker,
    previousVersionId: before,
    versionId: after,
    ...(buildInfoUrl ? { servedBefore, servedAfter } : {}),
  };
  return checkObservability
    ? checkObservability().then(() => receipt)
    : receipt;
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/u, '');
    if (key === 'strict') flags.strict = true;
    else if (key === 'expect-before-absent') flags.expectBeforeAbsent = true;
    else if (key === 'satellite-fence') flags.satelliteFence = true;
    else {
      assert.ok(argv[i + 1] !== undefined, `missing value for --${key}`);
      flags[key.replace(/-(\w)/gu, (_, c) => c.toUpperCase())] = argv[++i];
    }
  }
  return flags;
}

function main([command, ...argv]) {
  const flags = parseFlags(argv);
  const deps = flags.satelliteFence
    ? {
        beforeWrite: () =>
          execFileSync(
            process.execPath,
            ['scripts/ci/satellite-workers-production.mjs', 'fence'],
            { stdio: ['ignore', 'inherit', 'inherit'], timeout: 45_000 }
          ),
      }
    : undefined;
  if (command === 'capture') {
    const result = capture(flags.worker);
    if (flags.out) writeFileSync(flags.out, `${JSON.stringify(result)}\n`);
    return { worker: result.worker, versionId: result.versionId };
  }
  if (command === 'publish') return publish(flags, deps);
  if (command === 'dry-run') {
    // Credential-free: cf checks the Build Output without uploading.
    assert.ok(flags.build, 'dry-run needs --build <dir>');
    const env = { ...process.env };
    for (const name of [
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_API_KEY',
      'CLOUDFLARE_EMAIL',
    ])
      delete env[name];
    cf(
      [
        'deploy',
        '--prebuilt',
        '--mode',
        'production',
        '--dry-run',
        '--no-provision',
      ],
      {
        cwd: flags.build,
        env,
      }
    );
    return { build: flags.build, dryRun: true };
  }
  if (command === 'assign') return assign(flags, deps);
  throw new Error(
    'usage: void-cf-publisher.mjs capture|publish|assign|dry-run ...'
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
