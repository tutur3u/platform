// Offers main's signed Type Check results to the cache Worker, at most once an
// hour and only when they differ from what was stored in the last day.
//
// Two short-lived GitHub artifacts carry the state. `turbo-cache-attempt` is
// uploaded before a write, so a failed write also waits for the next hour.
// `turbo-cache-stored-<digest>` follows a stored write and names its results.
// After a day it is gone and the same results are stored again, because
// readers accept a result for a limited time only.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { codeDigest, policy, readSnapshotFile } = require('./turbo-snapshot');
const { maxBytes, readBounded, upload } = require('./turbo-snapshot-store');
const { decode, encode } = require('./turbo-snapshot-transfer');

const api = 'https://api.github.com/repos/tutur3u/platform/actions/artifacts';
const family = 'type-check';
const intervalMs = 60 * 60 * 1000;
const attempt = 'turbo-cache-attempt';
const stored = 'turbo-cache-stored-';

function allowed(env, event) {
  return (
    env.SNAPSHOT_WRITER === 'enabled' &&
    policy(env, event) === 'main' &&
    env.GITHUB_EVENT_NAME === 'push' &&
    env.GITHUB_RUN_ATTEMPT === '1' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_WORKFLOW_REF ===
      'tutur3u/platform/.github/workflows/type-check.yaml@refs/heads/main' &&
    Boolean(env.SNAPSHOT_PUBLIC_KEY)
  );
}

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
  const recent = await mainArtifacts(env, attempt, send);
  if (recent.some((a) => !(now - Date.parse(a.created_at) >= intervalMs)))
    return null;
  const { results } = prepare(env, file);
  const known = await mainArtifacts(env, stored + results, send);
  return known.length ? null : results;
}

// One request and no retry: 'stored', 'older' or 'refused'.
async function write(env, event, file, send = fetch) {
  if (
    !allowed(env, event) ||
    ![
      'SNAPSHOT_ACCESS_ID',
      'SNAPSHOT_ACCESS_SECRET',
      'ACTIONS_ID_TOKEN_REQUEST_URL',
      'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
    ].every((name) => Boolean(env[name]))
  )
    return 'refused';
  const { body, tag } = prepare(env, file);
  return upload({ ...env, SNAPSHOT_FAMILY: family }, body, tag, send);
}

module.exports = { allowed, check, resultsDigest, write };

async function main(env, command) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const file = path.join('.turbo', 'snapshot-main', 'snapshot.json');
  const output = (name, value) =>
    fs.appendFileSync(env.GITHUB_OUTPUT, name + '=' + value + '\n');
  if (command === 'check') {
    const results = await check(env, event, file);
    if (results) output('results', results);
    console.log('Shared cache: ' + (results ? 'due.' : 'nothing to write.'));
  } else if (command === 'write') {
    const result = await write(env, event, file);
    if (result === 'stored') output('stored', 'true');
    if (result === 'refused')
      console.log('::warning title=Shared cache::The write was refused.');
    console.log('Shared cache: ' + result + '.');
  } else throw new Error('Unknown command');
}

if (require.main === module)
  main(process.env, process.argv[2]).catch(() =>
    console.log('::warning title=Shared cache::Unavailable. Nothing written.')
  );
