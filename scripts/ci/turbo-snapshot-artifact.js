// Fetches the newest signed main baseline as one file. The signature is checked
// before any of its content is written to the workspace.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { decode, maxBytes } = require('./turbo-snapshot-transfer');

const api = 'https://api.github.com/repos/tutur3u/platform/actions/artifacts';

async function download(env, dir, send = fetch, unzip = execFileSync) {
  const family = env.SNAPSHOT_FAMILY;
  if (!env.GH_TOKEN || !env.SNAPSHOT_PUBLIC_KEY) return false;
  const request = (url) =>
    send(url, {
      headers: {
        authorization: 'Bearer ' + env.GH_TOKEN,
        accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(45000),
    });
  const list = await request(
    api + '?per_page=30&name=turbo-snapshot-' + family
  );
  if (!list.ok) return false;
  const artifact = (await list.json()).artifacts?.find(
    ({ expired, size_in_bytes: size, workflow_run: run }) =>
      !expired &&
      size <= maxBytes &&
      run?.head_branch === 'main' &&
      run.head_repository_id === run.repository_id
  );
  if (!artifact) return false;
  const response = await request(api + '/' + Number(artifact.id) + '/zip');
  if (!response.ok) return false;
  const temp = fs.mkdtempSync(path.join(env.RUNNER_TEMP, 'turbo-artifact-'));
  try {
    const zip = path.join(temp, 'artifact.zip');
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > maxBytes) return false;
    fs.writeFileSync(zip, data);
    // Stream the single expected member; no path from the zip is ever written.
    const bundle = unzip('unzip', ['-p', zip, 'snapshot.json'], {
      maxBuffer: maxBytes + 1,
    });
    const { index } = JSON.parse(bundle.toString('utf8'));
    decode(bundle, index.signature, dir, family, env.SNAPSHOT_PUBLIC_KEY);
    return true;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { download };

async function fetchBaseline(env) {
  const { policy } = require('./turbo-snapshot');
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!policy(env, event)) return;
  await download(env, path.join('.turbo', 'snapshot-main'));
}

if (require.main === module) {
  fetchBaseline(process.env).catch(() =>
    console.warn('No usable Turbo baseline.')
  );
}
