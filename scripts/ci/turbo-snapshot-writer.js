// Offers main's signed Type Check results to the cache Worker, at most once an
// hour and only when they differ from what was stored in the last 12 hours.
//
// Two short-lived GitHub artifacts carry the state. `turbo-cache-attempt` is
// uploaded before a write, so a failed write also waits for the next hour.
// `turbo-cache-stored-<digest>` follows a stored write and names its results.
// After 12 hours the same results are stored again, because our machines accept
// a result for 24 hours only.
//
// `stop` ends all reads by our machines after a contradiction on main.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { codeDigest, policy, readSnapshotFile } = require('./turbo-snapshot');
const {
  maxBytes,
  readBounded,
  stopReads,
  upload,
} = require('./turbo-snapshot-store');
const { decode, encode } = require('./turbo-snapshot-transfer');

const api = 'https://api.github.com/repos/tutur3u/platform/actions/artifacts';
const family = 'type-check';
const intervalMs = 60 * 60 * 1000;
const attempt = 'turbo-cache-attempt';
const stored = 'turbo-cache-stored-';
const refreshMs = 12 * 60 * 60 * 1000;
const snapshotFile = path.join('.turbo', 'snapshot-main', 'snapshot.json');
// Uploaded by turbo-snapshot-watch.js after a contradiction, for seven days.
const contradiction = 'turbo-watch-type-check-stop';
const notStopped =
  '::error title=Machines not stopped::The shared cache did not record the stop. If machines read it, switch its Worker off now (turbo-remote-cache.mdx).';
const access = [
  'SNAPSHOT_ACCESS_ID',
  'SNAPSHOT_ACCESS_SECRET',
  'ACTIONS_ID_TOKEN_REQUEST_URL',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
];

function onMain(env, event) {
  return (
    policy(env, event) === 'main' &&
    env.GITHUB_EVENT_NAME === 'push' &&
    env.GITHUB_RUN_ATTEMPT === '1' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_WORKFLOW_REF ===
      'tutur3u/platform/.github/workflows/type-check.yaml@refs/heads/main'
  );
}

function allowed(env, event) {
  return (
    env.SNAPSHOT_WRITER === 'enabled' &&
    onMain(env, event) &&
    Boolean(env.SNAPSHOT_PUBLIC_KEY)
  );
}

// An unclear time counts as recent.
const recent = (artifacts, ms, now) =>
  artifacts.some((a) => !(now - Date.parse(a.created_at) >= ms));

// Names the results, not their bytes: archives and logs differ on every run.
function resultsDigest({ version, files, tasks = {} }) {
  const hashes = [...new Set(Object.keys(files).map((n) => n.slice(0, 16)))];
  const list = hashes
    .sort()
    .map((hash) => [hash, tasks[hash]?.workspace, tasks[hash]?.digest]);
  return createHash('sha256')
    .update(JSON.stringify([version, list]))
    .digest('hex');
}

// Verifies the file signed by this run and keeps only its listed content.
function prepare(env, file) {
  const data = readSnapshotFile(file, maxBytes);
  const { index } = JSON.parse(data.toString('utf8'));
  const scratch = fs.mkdtempSync(path.join(env.RUNNER_TEMP, 'writer-'));
  try {
    const verified = path.join(scratch, 'verified');
    decode(
      data,
      index.signature,
      verified,
      family,
      env.SNAPSHOT_PUBLIC_KEY,
      Number(env.GITHUB_RUN_ID)
    );
    const manifest = JSON.parse(index.body);
    if (manifest.commit !== env.GITHUB_SHA || manifest.code !== codeDigest())
      throw new Error('Snapshot belongs to another commit');
    return { ...encode(verified), results: resultsDigest(manifest) };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// Anyone who can open a pull request can upload an artifact with any name, so
// only those of this repository's main branch count.
async function mainArtifacts(env, name, send) {
  const response = await send(api + '?per_page=30&name=' + name, {
    headers: {
      authorization: 'Bearer ' + env.GH_TOKEN,
      accept: 'application/vnd.github+json',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('GitHub artifact list unavailable');
  const { artifacts } = JSON.parse(
    (await readBounded(response, 1024 * 1024)).toString('utf8')
  );
  if (!Array.isArray(artifacts)) throw new Error('Invalid artifact list');
  return artifacts.filter(
    ({ name: found, expired, workflow_run: run }) =>
      found === name &&
      !expired &&
      run?.head_branch === 'main' &&
      run.head_repository_id === run.repository_id
  );
}

// Returns the digest of results that are due, or null. An unreadable list
// throws, and the caller then writes nothing.
async function check(env, event, file, send = fetch, now = Date.now()) {
  if (!allowed(env, event) || !env.GH_TOKEN) return null;
  if (recent(await mainArtifacts(env, attempt, send), intervalMs, now))
    return null;
  // Holds back new results even if the Worker never received the stop.
  if ((await mainArtifacts(env, contradiction, send)).length) return null;
  const { results } = prepare(env, file);
  const known = await mainArtifacts(env, stored + results, send);
  return recent(known, refreshMs, now) ? null : results;
}

// One request and no retry: 'stored', 'older' or 'refused'. It does not look at
// main's verdicts, so jobs call it through turbo-snapshot-send.js.
async function write(env, event, file, send = fetch) {
  if (!allowed(env, event) || !access.every((name) => env[name]))
    return 'refused';
  const { body, tag } = prepare(env, file);
  return upload({ ...env, SNAPSHOT_FAMILY: family }, body, tag, send);
}

// A stop may safely arrive twice, so it is tried three times.
async function stop(env, event, send = fetch, wait = 10_000) {
  if (!onMain(env, event) || !access.every((name) => env[name])) return false;
  for (let tries = 3; tries > 0; tries--) {
    try {
      if (await stopReads({ ...env, SNAPSHOT_FAMILY: family }, send))
        return true;
    } catch {
      // The request holds credentials, so its error is not shown.
    }
    if (tries > 1) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return false;
}

module.exports = {
  allowed,
  check,
  contradiction,
  resultsDigest,
  snapshotFile,
  stop,
  write,
};

async function main(env, command) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const output = (name, value) =>
    fs.appendFileSync(env.GITHUB_OUTPUT, name + '=' + value + '\n');
  if (command === 'check') {
    const results = await check(env, event, snapshotFile);
    if (results) output('results', results);
    console.log('Shared cache: ' + (results ? 'due.' : 'nothing to write.'));
  } else if (command === 'stop') {
    if (await stop(env, event)) {
      console.log('Shared cache: machines are stopped.');
      return;
    }
    console.log(notStopped);
    process.exitCode = 1;
  } else throw new Error('Unknown command');
}

if (require.main === module)
  main(process.env, process.argv[2]).catch(() => {
    // A writer that fails may stay quiet; a stop that fails must not.
    if (process.argv[2] === 'stop') {
      console.log(notStopped);
      process.exitCode = 1;
    } else
      console.log(
        '::warning title=Shared cache::Unavailable. Nothing written.'
      );
  });
