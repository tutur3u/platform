// Usage: share-pictures.mjs, with STABLE_CHECK_AGE_KEY, after `ci-transport.mjs
// tool` and the download of the files below.
// The pictures of run 52618448676 are locked to the key of the checks alone,
// which only GitHub has. This locks the same three once more, to that key and
// to the one of the handover, so that a person can read why the checks failed.
// It knows no other file. An open picture exists in the memory of this process
// only: never on the disk, and the log gets checksums and sizes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkRecipient, handoverRecipient, pathsIn } from './transport.mjs';

export const RUN = '52618448676';
/** The three locked files, each with the number that GitHub gave it. */
export const PICTURES = [
  {
    artifact: '18185079626',
    name: `stable-pictures-1.0.0-${RUN}`,
    size: 1118091,
    sha256: '4b3fe55256745f5eb5c93d395e5988fb1bf8fff025bbd7a139852880ce661c12',
  },
  {
    artifact: '18188220038',
    name: `stable-pictures-1.0.3-${RUN}`,
    size: 1042283,
    sha256: '11c10d13651783529e5276e037cdb6bcae5ed1094cbdc42b3ca11cc0a19a7333',
  },
  {
    artifact: '18187416333',
    name: `stable-pictures-1.1.0-${RUN}`,
    size: 539387,
    sha256: '3c2eba7a79a5252308b9599b8479e775965bb26cfcf81aab30ab2adeef4debe9',
  },
];
const LOCKED = 'pictures.age';
const LIMIT = 16 * 1024 * 1024;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Takes and gives bytes. What `age` says goes nowhere. */
function ageWith(program, execute) {
  const run = (args, input) =>
    execute(program, args, {
      env: { PATH: '/usr/bin:/bin' },
      input,
      maxBuffer: LIMIT,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 120_000,
    });
  return {
    /** The key is input: in no file, no argument and no variable. */
    open: (key, file) => run(['-d', '-i', '-', file], `${key.trim()}\n`),
    lock: (all, bytes) =>
      run(
        all.flatMap((to) => ['-r', to]),
        bytes
      ),
  };
}

/** For how many keys a file is locked, as its open first lines say. */
export function locksOf(bytes) {
  const lines = bytes.subarray(0, 4096).toString('latin1').split('\n');
  const end = lines.findIndex((line) => line.startsWith('--- '));
  if (lines[0] !== 'age-encryption.org/v1' || end < 0)
    throw new Error('This is no locked file');
  return lines.slice(1, end).filter((line) => line.startsWith('-> ')).length;
}

export function sharePictures(env, execute = execFileSync, all = PICTURES) {
  const key = env.STABLE_CHECK_AGE_KEY;
  delete env.STABLE_CHECK_AGE_KEY;
  if (!key?.trim()) throw new Error('The key is not there');
  const { age: program, incoming } = pathsIn(env.RUNNER_TEMP);
  const age = ageWith(program, execute);
  const to = [checkRecipient(), handoverRecipient()];

  // All three are the known ones before the first is opened.
  const names = all.map(({ name }) => name).sort();
  if (readdirSync(incoming).sort().join() !== names.join())
    throw new Error('These are other files');
  const files = all.map(({ name, size, sha256: sum }) => {
    const file = join(incoming, name, LOCKED);
    if (readdirSync(join(incoming, name)).join() !== LOCKED)
      throw new Error('There is more than the locked file');
    const bytes = readFileSync(file);
    if (bytes.length !== size || sha256(bytes) !== sum)
      throw new Error('A file is another one');
    return { file, name, size, sum };
  });

  const shared = join(env.RUNNER_TEMP, 'shared');
  mkdirSync(shared, { mode: 0o700 });
  return files.map(({ file, name, size, sum }) => {
    const pictures = age.open(key, file);
    if (!pictures.length) throw new Error('Nothing was in it');
    const locked = age.lock(to, pictures);
    if (locksOf(locked) !== to.length) throw new Error('A lock is missing');
    const target = join(shared, `${name}.age`);
    writeFileSync(target, locked, { flag: 'wx', mode: 0o600 });
    // Read back from the disk, as it will be uploaded.
    if (!age.open(key, target).equals(pictures))
      throw new Error('It holds something else');
    return `${name}: ${size} bytes ${sum} -> ${locked.length} bytes ${sha256(locked)}`;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    for (const line of sharePictures(process.env)) console.log(line);
  } catch {
    // What a command said may hold a path or a part of a key.
    console.error('The pictures were not locked again');
    process.exitCode = 1;
  }
}
