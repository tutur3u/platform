const { createHash, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  policy,
  readSnapshotFile,
  restore,
  replaceDirectory,
  codeDigest,
  version,
} = require('./turbo-snapshot');

const maxBytes = 96 * 1024 * 1024;
const worker = 'https://cache.tuturuuu.com/v8/artifacts/';

// One PUT and GET per Type Check run. Never auto-renew.
function inWindow(env, now = Date.now()) {
  const first = Number(env.SNAPSHOT_FIRST_RUN);
  const run = Number(env.GITHUB_RUN_NUMBER);
  const start = Date.parse(env.SNAPSHOT_START_UTC);
  return (
    Number.isSafeInteger(first) &&
    first > 0 &&
    Number.isSafeInteger(run) &&
    run >= first &&
    run - first < 50 &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(env.SNAPSHOT_START_UTC) &&
    start <= now &&
    now - start < 86400000
  );
}

function enabled(env, event) {
  const family = env.SNAPSHOT_FAMILY;
  const workflow = 'type-check';
  return (
    family === workflow &&
    inWindow(env) &&
    env.GITHUB_EVENT_NAME === 'push' &&
    ['GET', 'PUT'].includes(env.SNAPSHOT_METHOD) &&
    env.GITHUB_WORKFLOW_REF ===
      'tutur3u/platform/.github/workflows/' +
        workflow +
        '.yaml@refs/heads/main' &&
    policy(env, event) === 'main' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_RUN_ATTEMPT === '1' &&
    env.SNAPSHOT_TRANSFER === 'enabled' &&
    [
      'SNAPSHOT_ACCESS_ID',
      'SNAPSHOT_ACCESS_SECRET',
      'SNAPSHOT_WORKER_TOKEN',
      'SNAPSHOT_PUBLIC_KEY',
    ].every((k) => Boolean(env[k]))
  );
}

function encode(dir) {
  const index = JSON.parse(
    fs.readFileSync(path.join(dir, 'index.json'), 'utf8')
  );
  const files = Object.entries(JSON.parse(index.body).files).map(([name]) => {
    if (!/^[0-9a-f]{16}(?:\.tar\.zst|-meta\.json|-manifest\.json)$/.test(name))
      throw new Error('Unexpected file');
    return [name, fs.readFileSync(path.join(dir, name), 'base64')];
  });
  return {
    body: Buffer.from(
      JSON.stringify({
        index: { body: index.body, signature: index.signature },
        files,
      })
    ),
    tag: index.signature,
  };
}

function decode(buffer, tag, dir, family, publicKey) {
  if (buffer.length > maxBytes) throw new Error('Snapshot too large');
  const { index, files } = JSON.parse(buffer.toString('utf8'));
  if (
    typeof index.body !== 'string' ||
    typeof tag !== 'string' ||
    tag.length !== 88 ||
    Buffer.from(tag, 'base64').toString('base64') !== tag ||
    tag !== index.signature ||
    !verify(
      null,
      Buffer.from(index.body),
      publicKey,
      Buffer.from(tag, 'base64')
    )
  )
    throw new Error('Invalid snapshot signature');
  const manifest = JSON.parse(index.body);
  if (
    manifest.family !== family ||
    manifest.scope !== 'main' ||
    manifest.version !== version ||
    !Array.isArray(files) ||
    files.length !== Object.keys(manifest.files).length
  )
    throw new Error('Invalid snapshot scope');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const temp = fs.mkdtempSync(path.join(path.dirname(dir), 'incoming-'));
  try {
    for (const [name, data] of files) {
      if (
        typeof name !== 'string' ||
        !Object.hasOwn(manifest.files, name) ||
        !/^[0-9a-f]{16}(?:\.tar\.zst|-meta\.json|-manifest\.json)$/.test(
          name
        ) ||
        typeof data !== 'string'
      )
        throw new Error('Unexpected file');
      fs.writeFileSync(path.join(temp, name), Buffer.from(data, 'base64'), {
        flag: 'wx',
      });
    }
    fs.writeFileSync(path.join(temp, 'index.json'), JSON.stringify(index), {
      flag: 'wx',
    });
    const checked = path.join(temp, 'checked');
    restore({
      source: temp,
      target: checked,
      family,
      scope: 'main',
      // Transport checks the signed bundle in scratch space. The task job
      // independently supplies its own HEAD tree before installing entries.
      code: manifest.code,
      publicKey,
    });
    fs.copyFileSync(
      path.join(temp, 'index.json'),
      path.join(checked, 'index.json')
    );
    fs.writeFileSync(path.join(checked, 'snapshot.json'), buffer);
    replaceDirectory(checked, dir);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function transfer(
  env,
  event,
  send = fetch,
  dir = env.SNAPSHOT_METHOD === 'PUT'
    ? '.turbo/outgoing'
    : '.turbo/snapshot-main'
) {
  if (!enabled(env, event)) return false;
  const family = env.SNAPSHOT_FAMILY;
  const id = createHash('sha256')
    .update('turbo-v3/Linux/X64/main/' + family)
    .digest('hex');
  const method = env.SNAPSHOT_METHOD;
  if (!['GET', 'PUT'].includes(method)) return false;
  const headers = {
    'CF-Access-Client-Id': env.SNAPSHOT_ACCESS_ID,
    'CF-Access-Client-Secret': env.SNAPSHOT_ACCESS_SECRET,
    authorization: 'Bearer ' + env.SNAPSHOT_WORKER_TOKEN,
    'x-snapshot-slot': String(
      Number(env.GITHUB_RUN_NUMBER) - Number(env.SNAPSHOT_FIRST_RUN)
    ),
  };
  let body;
  if (method === 'PUT') {
    const bundle = path.join(dir, 'snapshot.json');
    const incoming = readSnapshotFile(bundle, maxBytes);
    const { index } = JSON.parse(incoming);
    const tag = index.signature;
    const scratch = fs.mkdtempSync(path.join(env.RUNNER_TEMP, 'mirror-'));
    try {
      decode(
        incoming,
        tag,
        path.join(scratch, 'verified'),
        family,
        env.SNAPSHOT_PUBLIC_KEY
      );
      if (JSON.parse(index.body).code !== codeDigest()) return false;
      // Only send the verified manifest and its listed files.
      body = encode(path.join(scratch, 'verified')).body;
      if (body.length > maxBytes) return false;
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
    headers['x-artifact-tag'] = tag;
    headers['content-type'] = 'application/octet-stream';
  }
  if (!inWindow(env)) return false;
  const response = await send(worker + id, {
    method,
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
  });
  if (method === 'PUT' || response.status !== 200) {
    await response.body?.cancel();
    return method === 'PUT' && response.status === 202;
  }
  const length = Number(response.headers.get('content-length'));
  if (
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    length > maxBytes ||
    response.headers.get('content-type') !== 'application/octet-stream'
  ) {
    await response.body?.cancel();
    return false;
  }
  const data = Buffer.alloc(length);
  let offset = 0;
  for await (const part of response.body) {
    if (offset + part.length > length) throw new Error('Invalid snapshot size');
    data.set(part, offset);
    offset += part.length;
  }
  if (offset !== length || !inWindow(env)) return false;
  const received = JSON.parse(data.toString('utf8'));
  if (JSON.parse(received.index.body).code !== codeDigest()) return false;
  decode(
    data,
    response.headers.get('x-artifact-tag'),
    dir,
    family,
    env.SNAPSHOT_PUBLIC_KEY
  );
  return true;
}

module.exports = { inWindow, transfer, enabled, encode, decode, maxBytes };
if (require.main === module) {
  Promise.resolve()
    .then(() =>
      transfer(
        process.env,
        JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
      )
    )
    .catch(() => false)
    .then((ok) => {
      if (ok) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'ready=true\n');
      else
        console.log(
          'Shared cache unavailable or paused. Continuing with normal CI.'
        );
    });
}
