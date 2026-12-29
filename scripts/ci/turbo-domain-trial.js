const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { createHash, generateKeyPairSync } = require('node:crypto');
const {
  codeDigest,
  pack,
  policy,
  restore,
  readSnapshotFile,
} = require('./turbo-snapshot');
const { encode, decode } = require('./turbo-snapshot-transfer');

const dir = '.turbo/domain-trial';
const family = 'type-check';
const pkg = '@tuturuuu/turbo-cache';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const url =
  'https://cache.tuturuuu.com/v8/artifacts/' +
  digest('turbo-v3/Linux/X64/main/type-check');
const limit = 8 * 1024 * 1024;

function trusted(env, event) {
  return (
    policy(env, event) === 'main' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_WORKFLOW_REF ===
      'tutur3u/platform/.github/workflows/turbo-cache-domain-trial.yaml@refs/heads/main' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_RUN_ATTEMPT === '1'
  );
}

function check(cache, expected) {
  const runs = '.turbo/runs';
  const before = new Set(fs.existsSync(runs) ? fs.readdirSync(runs) : []);
  execFileSync(
    'bun',
    ['turbo:local', 'run', family, '--filter=' + pkg, '--only', '--summarize'],
    {
      stdio: 'inherit',
      env: { ...process.env, TURBO_CACHE_DIR: cache },
    }
  );
  const created = fs
    .readdirSync(runs)
    .filter((n) => n.endsWith('.json') && !before.has(n));
  assert.equal(created.length, 1);
  const { tasks, execution } = JSON.parse(
    fs.readFileSync(runs + '/' + created[0], 'utf8')
  );
  assert.equal(execution.exitCode, 0);
  assert.equal(tasks.length, 1);
  const [task] = tasks;
  assert.equal(task.taskId, pkg + '#type-check');
  assert.equal(task.execution.exitCode, 0);
  assert.equal(task.cache.status, expected);
  assert.ok(!task.cache.remote);
  if (expected === 'HIT') assert.ok(task.cache.local);
  // The package runs tsc with noEmit. Its result is the exit code and diagnostic log.
  return {
    hash: task.hash,
    exit: task.execution.exitCode,
    log: digest(
      fs.readFileSync('apps/turbo-cache/.turbo/turbo-type-check.log')
    ),
  };
}

function fresh() {
  fs.mkdirSync('.turbo', { recursive: true });
  fs.mkdirSync(dir);
  const result = check(dir + '/cold', 'MISS');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const code = codeDigest();
  const target = dir + '/out';
  fs.mkdirSync(target);
  assert.ok(
    pack({
      source: dir + '/cold',
      target,
      family,
      scope: 'main',
      code,
      key: privateKey,
      limit,
    })
  );
  const { body, tag } = encode(target);
  assert.ok(body.length <= limit);
  fs.writeFileSync(dir + '/body', body, { flag: 'wx' });
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    'receipt=' +
      JSON.stringify({
        result,
        code,
        tag,
        sha: digest(body),
        key: publicKey.export({ format: 'pem', type: 'spki' }),
      }) +
      '\n'
  );
}

async function exchange(env, body, tag, send = fetch) {
  assert.ok(body.length > 0 && body.length <= limit);
  assert.equal(env.TRIAL_SHA, env.GITHUB_SHA);
  assert.equal(env.TRIAL_RUN, env.GITHUB_RUN_NUMBER);
  assert.ok(env.TRIAL_ID && env.TRIAL_SECRET && env.TRIAL_TOKEN?.length >= 32);
  const start = Date.parse(env.TRIAL_START);
  const headers = {
    'CF-Access-Client-Id': env.TRIAL_ID,
    'CF-Access-Client-Secret': env.TRIAL_SECRET,
    'x-snapshot-slot': '0',
  };
  const rays = new Set();
  async function request(method, token, status, identity = headers) {
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 0 && elapsed < 900000);
    const upload = method === 'PUT';
    const response = await send(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: {
        ...identity,
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(upload
          ? {
              'x-artifact-tag': tag,
              'content-type': 'application/octet-stream',
            }
          : {}),
      },
      body: upload ? body : undefined,
    });
    const ray = response.headers.get('cf-ray');
    assert.match(ray, /^[a-f0-9]{16}-[A-Z]{3}$/);
    assert.ok(!rays.has(ray));
    rays.add(ray);
    console.log('cache.tuturuuu.com', method, response.status, ray);
    assert.equal(response.status, status);
    if (status !== 200) {
      await response.body?.cancel();
      return;
    }
    assert.equal(response.headers.get('content-length'), String(body.length));
    assert.equal(
      response.headers.get('content-type'),
      'application/octet-stream'
    );
    assert.ok(response.headers.get('x-artifact-tag') === tag);
    const received = Buffer.alloc(body.length);
    let offset = 0;
    for await (const chunk of response.body) {
      assert.ok(offset + chunk.length <= body.length);
      received.set(chunk, offset);
      offset += chunk.length;
    }
    assert.ok(offset === body.length && received.equals(body));
    return received;
  }
  await request('GET', null, 403, {});
  await request('GET', null, 403, {
    'CF-Access-Client-Id': 'invalid.access',
    'CF-Access-Client-Secret': 'invalid',
  });
  await request('GET', null, 401);
  await request('GET', 'x'.repeat(48), 401);
  await request('PUT', env.TRIAL_TOKEN, 202);
  return request('GET', env.TRIAL_TOKEN, 200);
}

async function main(env, phase) {
  assert.ok(
    trusted(env, JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')))
  );
  if (phase === 'fresh') return fresh();
  const receipt = JSON.parse(env.RECEIPT);
  if (phase === 'transfer') {
    const body = readSnapshotFile(dir + '/body', limit);
    assert.equal(digest(body), receipt.sha);
    const signed = JSON.parse(body);
    assert.equal(JSON.parse(signed.index.body).code, receipt.code);
    decode(body, receipt.tag, dir + '/checked', family, receipt.key);
    const received = await exchange(env, body, receipt.tag);
    fs.writeFileSync(dir + '/received', received, { flag: 'wx' });
    return;
  }
  assert.equal(phase, 'compare');
  const received = readSnapshotFile(dir + '/received', limit);
  assert.equal(digest(received), receipt.sha);
  const source = dir + '/verified';
  const target = dir + '/returned';
  assert.equal(codeDigest(), receipt.code);
  decode(received, receipt.tag, source, family, receipt.key);
  const hashes = restore({
    source,
    target,
    family,
    scope: 'main',
    code: receipt.code,
    publicKey: receipt.key,
  });
  assert.ok(hashes.size === 1 && hashes.has(receipt.result.hash));
  const log = 'apps/turbo-cache/.turbo/turbo-type-check.log';
  assert.ok(!fs.existsSync(log));
  const warm = check(target, 'HIT');
  assert.deepEqual(warm, receipt.result);
  const input = 'apps/turbo-cache/src/config.ts';
  const original = fs.readFileSync(input);
  try {
    fs.appendFileSync(input, '\n// Cache input control\n');
    fs.unlinkSync(log);
    const changed = check(target, 'MISS');
    assert.notEqual(changed.hash, warm.hash);
    fs.unlinkSync(log);
    const cold = check(dir + '/control', 'MISS');
    assert.deepEqual(changed, cold);
  } finally {
    fs.writeFileSync(input, original);
  }
  console.log(
    'cache.tuturuuu.com: signed hit matched cold output, changed input rebuilt and matched fresh control.'
  );
}
module.exports = { trusted, exchange };
if (require.main === module)
  main(process.env, process.argv[2]).catch(() => {
    console.error('Cache domain trial incomplete at ' + process.argv[2]);
    process.exitCode = 1;
  });
