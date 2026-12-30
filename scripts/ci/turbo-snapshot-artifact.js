// Fetches the newest signed main baseline as one file. The signature is checked
// before any of its content is written to the workspace.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { decode, maxBytes } = require('./turbo-snapshot-transfer');

const api = 'https://api.github.com/repos/tutur3u/platform/actions/artifacts';

async function readBounded(response, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const part of response.body) {
    bytes += part.byteLength;
    if (bytes > limit) throw new Error('Snapshot response too large');
    chunks.push(part);
  }
  return Buffer.concat(chunks, bytes);
}

function client(token, send = fetch) {
  return (url) =>
    send(url, {
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(45000),
    });
}

// Only runs on main of this repository. A fork may also call its branch main.
const fromMain = ({ expired, workflow_run: run }) =>
  !expired &&
  run?.head_branch === 'main' &&
  run.head_repository_id === run.repository_id;

// Reads one bounded member from memory. Never extracts archive paths.
function readMember(zip, name, limit, unzip = execFileSync) {
  return unzip(
    'python3',
    [
      '-I',
      '-c',
      `
import io, sys, zipfile
limit = int(sys.argv[1])
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    entries = archive.infolist()
    if len(entries) != 1 or entries[0].filename != sys.argv[2] or entries[0].file_size > limit:
        raise ValueError('Invalid snapshot archive')
    with archive.open(entries[0]) as member:
        sys.stdout.buffer.write(member.read(limit + 1))
`,
      String(limit),
      name,
    ],
    { input: zip, maxBuffer: limit, timeout: 15000 }
  );
}

// `trusted` narrows the runs whose results may be used. Without it every
// signed baseline from main qualifies.
async function download(env, dir, send = fetch, unzip, trusted = () => true) {
  const family = env.SNAPSHOT_FAMILY;
  if (!env.GH_TOKEN || !env.SNAPSHOT_PUBLIC_KEY) return false;
  const request = client(env.GH_TOKEN, send);
  const list = await request(
    api + '?per_page=30&name=turbo-snapshot-' + family
  );
  if (!list.ok) return false;
  const inventory = JSON.parse(
    (await readBounded(list, 1024 * 1024)).toString('utf8')
  );
  const artifact = inventory.artifacts?.find(
    (entry) =>
      fromMain(entry) &&
      entry.size_in_bytes <= maxBytes &&
      trusted(entry.workflow_run.id)
  );
  if (!artifact) return false;
  const response = await request(api + '/' + Number(artifact.id) + '/zip');
  if (!response.ok) return false;
  const bundle = readMember(
    await readBounded(response, maxBytes),
    'snapshot.json',
    maxBytes,
    unzip
  );
  const { index } = JSON.parse(bundle.toString('utf8'));
  decode(bundle, index.signature, dir, family, env.SNAPSHOT_PUBLIC_KEY);
  const { id, head_sha: commit } = artifact.workflow_run;
  console.log('Signed results from run ' + id + ', commit ' + commit);
  return true;
}

module.exports = { api, client, download, fromMain, readBounded, readMember };

async function fetchBaseline(env, send = fetch, unzip = undefined) {
  const { policy } = require('./turbo-snapshot');
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!policy(env, event)) return false;
  let trusted;
  if (env.SNAPSHOT_FAMILY === 'type-check') {
    const { goodRuns } = require('./turbo-snapshot-watch');
    const runs = await goodRuns(client(env.GH_TOKEN, send));
    trusted = (id) => runs.has(id);
  }
  return download(
    env,
    path.join('.turbo', 'snapshot-main'),
    send,
    unzip,
    trusted
  );
}
module.exports.fetchBaseline = fetchBaseline;

if (require.main === module) {
  fetchBaseline(process.env)
    .then((found) => {
      if (!found) console.log('No signed results to use. Everything runs.');
    })
    .catch((error) =>
      console.warn('No usable Turbo baseline: ' + error.message)
    );
}
