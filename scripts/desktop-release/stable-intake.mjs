import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  createWriteStream,
} from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assertFile, withAge, pathsIn } from '../desktop-stable/transport.mjs';
import { checkpoint } from './stable-checkpoint.mjs';
import { context, open } from './promotion-packet.mjs';

const env = process.env;
const tools = import.meta.dirname;
const files = [
  'macos-arm64.json',
  'dev-receipt.json',
  'release-identity.json',
  'speech-inputs.json',
];
export function address(origin, path) {
  const base = new URL(origin);
  assert.equal(base.protocol, 'https:');
  assert.equal(base.origin, origin);
  const url = new URL(path, base);
  assert.equal(url.origin, origin);
  assert.ok(!url.username && !url.password && !url.hash);
  return url;
}

export async function auth(origin, url) {
  assert.equal(address(origin, url).href, url.href);
  const issuer = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  assert.equal(issuer.protocol, 'https:');
  issuer.searchParams.set('audience', origin);
  const result = await fetch(issuer, {
    headers: { Authorization: 'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(result.status, 200);
  const { value } = await result.json();
  assert.ok(typeof value === 'string' && value.length > 0);
  return { Authorization: 'Bearer ' + value };
}

async function download(url, file, limit, headers = {}) {
  assert.ok(Number.isSafeInteger(limit) && limit > 0 && limit <= 2147483648);
  const res = await fetch(url, {
    headers,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(300000),
  });
  assert.equal(res.status, 200);
  let size = 0;
  await pipeline(
    res.body,
    async function* (stream) {
      for await (const chunk of stream) {
        size += chunk.length;
        assert.ok(size <= limit);
        yield chunk;
      }
    },
    createWriteStream(file, { mode: 0o600, flags: 'wx' })
  );
}

export async function refresh() {
  const { phase, run } = context(env);
  const dir = env.STABLE_CHECKPOINT_DIR;
  const url = address(
    env.STABLE_SCHEDULER_ORIGIN,
    '/v1/stable/' + run + '/' + phase
  );
  const response = await fetch(url, {
    headers: await auth(env.STABLE_SCHEDULER_ORIGIN, url),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200);
  const signature = response.headers.get('x-stable-signature');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    assert.ok(size <= 1048576);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  const input = open(raw, signature, env, Date.now());
  writeFileSync(join(dir, phase + '.json'), raw, { mode: 0o600 });
  writeFileSync(join(dir, phase + '.sig'), signature, { mode: 0o600 });
  return input;
}

export function assemble() {
  execFileSync(process.execPath, [join(tools, 'promotion-packet.mjs')], {
    timeout: 30000,
  });
  const packet = JSON.parse(
    readFileSync(join(env.STABLE_CHECKPOINT_DIR, 'promotion.json'), 'utf8')
  );
  assert.equal(packet.toolsSha, env.GITHUB_SHA);
  return packet;
}

export function inputPin(item) {
  for (const field of ['sha256', 'plainSha256'])
    assert.match(item[field], /^[a-f0-9]{64}$/u);
  for (const field of ['size', 'plainSize'])
    assert.ok(
      Number.isSafeInteger(item[field]) &&
        item[field] > 0 &&
        item[field] <= 2147483648
    );
  assert.notEqual(item.sha256, item.plainSha256);
  assert.ok(item.size > item.plainSize);
}

export async function intake() {
  const { phase } = context(env);
  const temp = env.RUNNER_TEMP;
  const dir = env.STABLE_CHECKPOINT_DIR;
  const key =
    phase === 'sign' ? env.CANARY_SIGNING_AGE_KEY : env.STABLE_CHECK_AGE_KEY;
  delete env.CANARY_SIGNING_AGE_KEY;
  delete env.STABLE_CHECK_AGE_KEY;
  assert.ok(key);
  mkdirSync(dir, { mode: 0o700 });
  const { facts } = await refresh();
  const run = (file, args) =>
    execFileSync(file, args, { timeout: 300000, stdio: 'pipe' });
  run(process.execPath, [
    join(tools, '../desktop-canary/ci-transport.mjs'),
    'tool',
  ]);
  const age = withAge(pathsIn(temp));
  async function receive(role) {
    const item = facts.inputs[role];
    inputPin(item);
    const file = join(dir, role === 'source' ? 'source.bundle' : role);
    const url = address(env.STABLE_INPUT_ORIGIN, item.url);
    assert.match(facts.reservation.id, /^[a-f0-9]{64}$/u);
    assert.equal(
      url.href,
      env.STABLE_INPUT_ORIGIN +
        '/v1/inputs/' +
        [
          env.GITHUB_RUN_ID,
          phase,
          facts.reservation.id,
          role,
          item.sha256,
        ].join('/')
    );
    assert.ok(item.expiresAt > Date.now());
    await download(
      url,
      file + '.age',
      item.size,
      await auth(env.STABLE_INPUT_ORIGIN, url)
    );
    await assertFile(file + '.age', item.sha256, item.size);
    age.open(key, file + '.age', file);
    await assertFile(file, item.plainSha256, item.plainSize);
    return file;
  }
  const archive = await receive('checkpoint');
  const names = run('/usr/bin/tar', ['-tf', archive])
    .toString()
    .trimEnd()
    .split('\n');
  assert.deepEqual(names.sort(), [...files].sort());
  for (const line of run('/usr/bin/tar', ['-tvf', archive])
    .toString()
    .trimEnd()
    .split('\n'))
    assert.ok(line.startsWith('-') && !line.includes(' link to '));
  for (const file of files) {
    const bytes = run('/usr/bin/tar', ['-xOf', archive, file]);
    writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 });
  }
  const { target } = checkpoint(dir);
  assemble();
  if (phase === 'package') {
    const bundle = await receive('source');
    const source = join(dir, 'source');
    run('/usr/bin/git', ['init', '--quiet', source]);
    const git = (...args) => run('/usr/bin/git', ['-C', source, ...args]);
    const refs = git('bundle', 'list-heads', bundle)
      .toString()
      .trim()
      .split('\n');
    assert.equal(refs.length, 1);
    assert.equal(refs[0].split(' ')[0], target.sha);
    git(
      'fetch',
      '--no-tags',
      '--no-write-fetch-head',
      '--depth=1',
      env.GITHUB_WORKSPACE,
      target.reviewedSource
    );
    git('bundle', 'verify', bundle);
    git('bundle', 'unbundle', bundle);
    assert.equal(
      git('rev-list', '--parents', '-1', target.sha).toString().trim(),
      target.sha + ' ' + target.reviewedSource
    );
    for (const entry of git(
      'ls-tree',
      '-r',
      target.sha,
      '--',
      ...Object.keys(target.inputs)
    )
      .toString()
      .trim()
      .split('\n'))
      assert.match(entry, /^100(644|755) blob /u);
    const delta = git(
      'diff',
      '--name-only',
      '--no-renames',
      target.reviewedSource,
      target.sha
    )
      .toString()
      .trim()
      .split('\n');
    assert.equal(delta.length, 2);
    for (const path of delta) assert.ok(Object.hasOwn(target.inputs, path));
    git('checkout', '--detach', target.sha);
  }
  if (phase === 'sign') {
    await assertFile(
      await receive('engine'),
      target.engineSha256,
      target.engineBytes
    );
  }
  if (['sign', 'installed', 'publish'].includes(phase)) {
    const cipher = join(temp, 'incoming/payload.age');
    await assertFile(cipher, env.CIPHER);
    const plain = join(
      temp,
      phase === 'sign' ? 'unsigned/Tuturuuu-macos-unsigned.tar' : 'Stable.zip'
    );
    if (phase === 'sign') mkdirSync(join(temp, 'unsigned'), { mode: 0o700 });
    age.open(key, cipher, plain);
    await assertFile(plain, env.PLAIN);
    assert.equal(facts.artifact.sha256, env.PLAIN);
  }
  if (phase === 'installed') {
    const previous = join(temp, 'previous.zip');
    const sum =
      '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a';
    assert.equal(facts.previous.sha256, sum);
    await download(
      'https://tuturuuu.com/desktop/download/1.1.1/Tuturuuu-macos-arm64.zip',
      previous,
      177698607
    );
    await assertFile(previous, sum, 177698607);
  }
}
if (import.meta.main)
  try {
    await intake();
  } catch {
    console.error(
      'Protected intake failed. Check scheduler origin, signed phase, audience, encrypted inputs and artifact pins.'
    );
    process.exitCode = 1;
  }
