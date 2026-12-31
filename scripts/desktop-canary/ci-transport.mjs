import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import {
  writeFileSync,
  createWriteStream,
  createReadStream,
  mkdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { engine, encryptedEngine, manifest } from './ci-pin.mjs';

const version = '1.4.0';
const archive =
  'https://github.com/FiloSottile/age/releases/download/v' +
  version +
  '/age-v' +
  version +
  '-darwin-arm64.tar.gz';
const pin = '4df1e454ac5385da12332df159e74c1c834cd59aac80dc084d0dcac3a9ce4876';

export function engineUrl(raw) {
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash
    )
      return url;
  } catch {}
  throw new Error('Unapproved engine release');
}

async function fetchEngine(file) {
  const response = await fetch(engineUrl(process.env.CANARY_ENGINE_URL), {
    redirect: 'error',
    signal: AbortSignal.timeout(300000),
  });
  if (response.status !== 200 || !response.body)
    throw new Error('Engine unavailable');
  let size = 0;
  const digest = createHash('sha256');
  await pipeline(
    response.body,
    async function* (source) {
      for await (const chunk of source) {
        size += chunk.length;
        if (size > encryptedEngine.size) throw new Error('Engine too large');
        digest.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(file, { flags: 'wx', mode: 0o600 })
  );
  verify(
    size,
    digest.digest('hex'),
    String(encryptedEngine.size),
    encryptedEngine.sha256
  );
}

export function recipient(text) {
  const keys = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  if (keys.length !== 1 || !/^age1(?:pq1)?[a-z0-9]{50,4096}$/u.test(keys[0]))
    throw new Error('Expected one native age recipient');
  return keys[0];
}

export function verify(size, digest, expectedSize, expectedDigest) {
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 2 ** 31 ||
    String(size) !== expectedSize ||
    !/^[a-f0-9]{64}$/u.test(expectedDigest ?? '') ||
    digest !== expectedDigest
  )
    throw new Error('Unexpected archive');
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function download(url, file, digest) {
  const result = execFileSync(
    '/usr/bin/curl',
    [
      '-qfsSL',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--max-redirs',
      '1',
      '--max-time',
      '300',
      '--max-filesize',
      '536870912',
      '--output',
      file,
      '--write-out',
      '%{url_effective}',
      url,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  if (
    (result !== url &&
      new URL(result).origin !==
        'https://release-assets.githubusercontent.com') ||
    (await sha256(file)) !== digest
  )
    throw new Error('Unverified release asset');
}

export function ownerRecipient(device, signing, returning) {
  const keys = [device, signing, returning].map(recipient);
  if (!/^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/u.test(keys[0]))
    throw new Error('Expected a native X25519 device recipient');
  if (new Set(keys).size !== 3) throw new Error('Distinct recipients required');
  return keys[0];
}

export function encryptOwner(zip, output, device) {
  const read = (name) =>
    readFileSync(join(import.meta.dirname, name + '.agepub'), 'utf8');
  const key = ownerRecipient(device, read('signing'), read('return'));
  execFileSync(
    join(process.env.RUNNER_TEMP, 'age/age'),
    ['-r', key, '-o', output, zip],
    {
      env: { PATH: '/usr/bin:/bin' },
      stdio: 'ignore',
      timeout: 300000,
    }
  );
}

async function main(mode) {
  const temp = process.env.RUNNER_TEMP;
  const age = join(temp, 'age/age');
  const tar = join(temp, 'unsigned/Tuturuuu-macos-unsigned.tar');
  const options = {
    env: { PATH: '/usr/bin:/bin' },
    stdio: ['pipe', 'ignore', 'pipe'],
    timeout: 300000,
  };
  if (mode === 'engine') return fetchEngine(join(temp, 'engine.age'));
  if (mode === 'tool') {
    const file = join(temp, 'age.tar.gz');
    await download(archive, file, pin);
    execFileSync(
      '/usr/bin/tar',
      ['-xzf', file, '-C', temp, 'age/age'],
      options
    );
    return;
  }
  if (mode === 'decrypt') {
    // Only this step reads the app's source. Other releases import this file
    // from a checkout that holds nothing but the scripts.
    const { serviceBytes } = await import('./shared-input.mjs');
    const key = process.env.CANARY_SIGNING_AGE_KEY;
    if (!key) throw new Error('Missing identity');
    const cipher = join(temp, 'engine.age');
    verify(
      statSync(cipher).size,
      await sha256(cipher),
      String(encryptedEngine.size),
      encryptedEngine.sha256
    );
    const frame = execFileSync(age, ['-d', '-i', '-', cipher], {
      ...options,
      stdio: ['pipe', 'pipe', 'ignore'],
      maxBuffer: engine.size + 16385,
      input: key.trim() + '\n',
    });
    writeFileSync(join(temp, 'lumen'), serviceBytes(frame, engine), {
      flag: 'wx',
      mode: 0o600,
    });
    mkdirSync(join(temp, 'unsigned'), { mode: 0o700 });
    execFileSync(
      age,
      ['-d', '-i', '-', '-o', tar, join(temp, 'incoming/unsigned.age')],
      {
        ...options,
        input: key.trim() + '\n',
      }
    );
    const size = statSync(tar).size;
    const digest = await sha256(tar);
    verify(size, digest, process.env.BUNDLE_SIZE, process.env.BUNDLE_SHA256);
    if (manifest(size, digest) !== process.env.BUNDLE_MANIFEST)
      throw new Error('Manifest mismatch');
    return;
  }
  const read = (name) =>
    recipient(
      readFileSync(join(import.meta.dirname, name + '.agepub'), 'utf8')
    );
  const signing = read('signing');
  const returning = read('return');
  if (signing === returning) throw new Error('Distinct recipients required');
  if (mode === 'unsigned')
    execFileSync(age, ['-r', signing, '-o', 'unsigned.age', tar], options);
  else if (mode === 'signed')
    execFileSync(
      age,
      ['-r', returning, '-o', 'Canary.zip.age', join(temp, 'Canary.zip')],
      options
    );
  else throw new Error('Unknown transfer');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.argv[2]).catch(() => {
    console.error('Canary transfer failed');
    process.exitCode = 1;
  });
