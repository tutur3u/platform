// Usage: transport.mjs ready | engine | open-unsigned | seal | open-release |
// open-successor | pictures
// Moves the app between the jobs of one run. The repository is public, and so
// are the artifacts of its runs. So an app leaves a Mac only encrypted: to the
// signing job before it is signed, and to the check of the update afterwards.
// `check.agepub` is the public half of the key of that check. Each step with a
// key starts `age` and nothing else.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UNSIGNED_BUNDLE } from '../desktop-deployment/macos-bundle.mjs';
import { recipient } from '../desktop-canary/ci-transport.mjs';
import { RELEASE_FILES, CHECKSUMS } from '../desktop-nightly/release-files.mjs';
import { encrypted, engine } from './engine-pin.mjs';

const SUM = /^[a-f0-9]{64}$/u;
/** The encrypted copy of the finished files. */
export const SEALED = 'Tuturuuu.release.age';

/** Whom the finished files are locked to. It opens nothing of Canary's. */
export function checkRecipient(folder = import.meta.dirname) {
  const read = (path) => recipient(readFileSync(path, 'utf8'));
  const canary = join(import.meta.dirname, '../desktop-canary');
  const own = read(join(folder, 'check.agepub'));
  for (const name of ['signing', 'return'])
    if (own === read(join(canary, `${name}.agepub`)))
      throw new Error('This is a key of Canary');
  return own;
}

export const pathsIn = (temp) => ({
  age: join(temp, 'age/age'),
  incoming: join(temp, 'incoming'),
  unsigned: join(temp, 'unsigned'),
  engineCipher: join(temp, 'engine.age'),
  engine: join(temp, 'lumen'),
  release: join(temp, 'release'),
  /** The private successor, in a folder of its own beside the release. */
  successor: join(temp, 'successor'),
  tar: join(temp, 'release.tar'),
  sealed: join(temp, 'sealed'),
  shown: join(temp, 'signed-use/shown'),
  shownTar: join(temp, 'pictures.tar'),
  pictures: join(temp, 'pictures.age'),
});

async function sumOf(path) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest('hex');
}

export async function assertFile(path, sum, size = null) {
  if (!SUM.test(sum ?? '')) throw new Error('A checksum is missing');
  if (size !== null && statSync(path).size !== size)
    throw new Error('A file has another size');
  if ((await sumOf(path)) !== sum) throw new Error('A file is another one');
}

/** The key goes in as input: into no file, no argument and no variable. */
export function withAge(paths, execute = execFileSync) {
  const run = (program, args, input) =>
    execute(program, args, {
      env: { PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 300_000,
    });
  return {
    open: (key, from, to) =>
      run(paths.age, ['-d', '-i', '-', '-o', to, from], `${key.trim()}\n`),
    lock: (to, from, into) =>
      run(paths.age, ['-r', recipient(to), '-o', into, from]),
  };
}

function take(env, name) {
  const value = env[name];
  delete env[name];
  if (!value?.trim()) throw new Error(`${name} is not there`);
  return value;
}

/** Only the encrypted Stable engine is fetched. The signing key is absent. */
export async function fetchStableEngine(
  env,
  file,
  fetcher = fetch,
  pin = encrypted
) {
  const url = new URL(take(env, 'STABLE_ENGINE_URL'));
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw new Error('Invalid Stable engine address');
  const response = await fetcher(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(300_000),
  });
  if (response.status !== 200 || !response.body)
    throw new Error('Stable engine unavailable');
  let size = 0;
  await pipeline(
    response.body,
    async function* (source) {
      for await (const part of source) {
        size += part.length;
        if (size > pin.size) throw new Error('Stable engine too large');
        yield part;
      }
    },
    createWriteStream(file, { flags: 'wx', mode: 0o600 })
  );
  await assertFile(file, pin.sha256, pin.size);
}

const say = (env, name, value) =>
  appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);

export function partOf({ RELEASE_PART: part }) {
  if (!['release', 'successor'].includes(part)) throw new Error('Which part?');
  return part;
}

/** The files of one part, which only the check of the update can open. */
async function openPart(part, env, paths, age) {
  const key = take(env, 'STABLE_CHECK_AGE_KEY');
  const tar = `${paths.tar}.${part}`;
  const sealed = join(paths.incoming, part, SEALED);
  const name = part.toUpperCase();
  // Exactly the file that the signing job had sealed in time.
  await assertFile(sealed, env[`${name}_SEALED_SHA256`]);
  age.open(key, sealed, tar);
  await assertFile(tar, env[`${name}_TAR_SHA256`]);
  mkdirSync(paths[part], { mode: 0o700 });
  execFileSync('/usr/bin/tar', ['-xf', tar, '-C', paths[part]]);
}

const MODES = {
  async engine(env, paths) {
    await fetchStableEngine(env, paths.engineCipher);
  },
  /** Before anything is built, or a signed app could not leave its Mac. */
  async ready() {
    checkRecipient();
  },
  async 'open-unsigned'(env, paths, age) {
    const key = take(env, 'CANARY_SIGNING_AGE_KEY');
    await assertFile(paths.engineCipher, encrypted.sha256, encrypted.size);
    age.open(key, paths.engineCipher, paths.engine);
    await assertFile(paths.engine, engine.sha256, engine.size);
    mkdirSync(paths.unsigned, { mode: 0o700 });
    const tar = join(paths.unsigned, UNSIGNED_BUNDLE);
    age.open(key, join(paths.incoming, 'unsigned.age'), tar);
    await assertFile(tar, env.BUNDLE_SHA256);
  },
  async seal(env, paths, age) {
    const files = [...RELEASE_FILES, CHECKSUMS].sort();
    execFileSync(
      '/usr/bin/tar',
      ['-cf', paths.tar, '-C', paths.release, ...files],
      { env: { PATH: '/usr/bin:/bin', COPYFILE_DISABLE: '1' } }
    );
    mkdirSync(paths.sealed, { mode: 0o700 });
    const sealed = join(paths.sealed, SEALED);
    age.lock(checkRecipient(), paths.tar, sealed);
    // Both parts of a run write their own names.
    const part = partOf(env);
    say(env, `${part}_tar`, await sumOf(paths.tar));
    say(env, `${part}_sealed`, await sumOf(sealed));
  },
  'open-release': (...all) => openPart('release', ...all),
  'open-successor': (...all) => openPart('successor', ...all),
  async pictures(env, paths, age) {
    if (!readdirSync(paths.shown).length) throw new Error('Nothing to keep');
    const { shown, shownTar } = paths;
    execFileSync('/usr/bin/tar', ['-cf', shownTar, '-C', shown, '.']);
    age.lock(checkRecipient(), paths.shownTar, paths.pictures);
  },
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const mode = process.argv[2];
  try {
    if (!Object.hasOwn(MODES, mode ?? '') || !process.env.RUNNER_TEMP)
      throw new Error('Unknown transfer');
    const paths = pathsIn(process.env.RUNNER_TEMP);
    await MODES[mode](process.env, paths, withAge(paths));
    console.log(`PASS ${mode}`);
  } catch {
    // What a command said may hold a path or a part of a key.
    console.error('The transfer failed');
    process.exitCode = 1;
  }
}
