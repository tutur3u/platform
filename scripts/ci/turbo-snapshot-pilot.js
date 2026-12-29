// A shadow comparison never supplies an artifact to the required checks.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const {
  policy,
  codeDigest,
  pack,
  restore,
  readSnapshotFile,
} = require('./turbo-snapshot');
const { inWindow, transfer, maxBytes } = require('./turbo-snapshot-transfer');

function allowed(env, event) {
  return (
    policy(env, event) === 'main' &&
    env.GITHUB_EVENT_NAME === 'push' &&
    env.GITHUB_RUN_ATTEMPT === '1' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_WORKFLOW_REF ===
      'tutur3u/platform/.github/workflows/type-check.yaml@refs/heads/main' &&
    env.SNAPSHOT_TRANSFER === 'enabled' &&
    env.SNAPSHOT_FAMILY === 'type-check' &&
    Boolean(env.SNAPSHOT_PUBLIC_KEY) &&
    inWindow(env)
  );
}

function summary(dir, restored = new Set()) {
  const names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  if (names.length !== 1) throw new Error('Expected one run summary');
  const { execution, tasks } = JSON.parse(
    fs.readFileSync(path.join(dir, names[0]), 'utf8')
  );
  if (
    execution.exitCode !== 0 ||
    execution.failed ||
    tasks.length === 0 ||
    tasks.some((t) => t.execution?.exitCode !== 0)
  )
    throw new Error('Incomplete type check');
  const hits = tasks.filter((t) => t.cache.status === 'HIT');
  if (
    hits.some((t) => !restored.has(t.hash) || !t.cache.local || t.cache.remote)
  )
    throw new Error('Unattributed cache hit');
  const list = tasks.map((t) => [t.taskId, t.hash]).sort();
  return {
    inventory: createHash('sha256').update(JSON.stringify(list)).digest('hex'),
    hits: hits.length,
    ms: execution.endTime - execution.startTime,
  };
}

function timing(env, start, end) {
  const duration = (value) => {
    if (
      typeof value !== 'string' ||
      !/^[0-9]+$/.test(value) ||
      !Number.isSafeInteger(Number(value))
    )
      throw new Error('Invalid comparison timing');
    return Number(value);
  };
  const fresh = duration(env.FRESH_MS);
  const transport = duration(env.TRANSPORT_MS);
  const setup = start - duration(env.SETUP_START_MS);
  if (
    setup < 0 ||
    end < start ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end)
  )
    throw new Error('Invalid comparison timing');
  return { setup, saved: fresh - transport - (end - start) };
}

async function pilot(env, phase) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const current = () => allowed(env, event);
  if (!current()) return;
  const output = (key, value) =>
    fs.appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n');
  const source = '.turbo/pilot-result';
  const family = 'type-check';
  if (phase === 'stage') {
    const fresh = summary('.turbo/runs');
    const target = '.turbo/pilot-candidate';
    fs.mkdirSync(target);
    if (
      !pack({
        source: '.turbo/cache',
        target,
        family,
        scope: 'main',
        stageOnly: true,
      })
    )
      return;
    output('inventory', fresh.inventory);
    output('elapsed', fresh.ms);
  } else if (phase === 'roundtrip') {
    const start = Date.now();
    let sent;
    const upload = (url, options) => {
      sent = createHash('sha256').update(options.body).digest('hex');
      return fetch(url, options);
    };
    if (!(await transfer({ ...env, SNAPSHOT_METHOD: 'PUT' }, event, upload)))
      return;
    if (
      !(await transfer(
        { ...env, SNAPSHOT_METHOD: 'GET' },
        event,
        fetch,
        source
      ))
    )
      return;
    const bundle = readSnapshotFile(source + '/snapshot.json', maxBytes);
    if (createHash('sha256').update(bundle).digest('hex') !== sent) return;
    output('transport', Date.now() - start);
  } else if (phase === 'compare') {
    const start = Date.now();
    const target = '.turbo/pilot-cache';
    if (fs.existsSync(target))
      throw new Error('Comparison cache already exists');
    const restored = restore({
      source,
      target,
      family,
      scope: 'main',
      publicKey: env.SNAPSHOT_PUBLIC_KEY,
      code: codeDigest(),
    });
    if (!current()) return;
    execFileSync(
      'bun',
      [
        'turbo:local',
        'run',
        'type-check',
        '--continue=always',
        '--concurrency=2',
        '--log-order=stream',
        '--filter=!@tuturuuu/tanstack-web',
        '--summarize',
      ],
      { stdio: 'inherit', env: { ...env, TURBO_CACHE_DIR: target } }
    );
    if (!current()) return;
    const warm = summary('.turbo/runs', restored);
    if (warm.inventory !== env.FRESH_INVENTORY)
      throw new Error('Task list or inputs changed');
    const { setup, saved } = timing(env, start, Date.now());
    fs.appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      'Cloudflare entries reused: ' +
        warm.hits +
        '. GitHub cache hits: 0. Fresh Type Check: ' +
        env.FRESH_MS +
        ' ms. Comparison setup: ' +
        setup +
        ' ms. Comparison saving including transfer and restore: ' +
        (saved / 60000).toFixed(2) +
        ' min. Required run saved 0 min.\n'
    );
  } else if (phase !== 'check') throw new Error('Unknown pilot phase');
  if (current()) output('ready', 'true');
}
module.exports = { allowed, summary, timing };
if (require.main === module)
  pilot(process.env, process.argv[2]).catch(() => {
    console.error('Pilot incomplete. No comparison accepted.');
    process.exitCode = 1;
  });
