import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdtemp,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { readFileSnapshot } from '../safe-fs.js';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const limit = 512 * 1024 * 1024;
const invalid = () => {
  throw new Error('Unexpected engine signing input');
};

async function snapshot(file) {
  const { data, stat } = await readFileSnapshot(file, { maxBytes: limit });
  if (
    !data.length ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    stat.size !== data.length ||
    stat.mode & 0o022
  )
    invalid();
  return { data, stat, digest: hash(data) };
}

// Only a private, disposable signer with no concurrent untrusted jobs may
// handle signing keys. Reject shared writable directories and linked parents.
async function parents(file) {
  for (let dir = dirname(resolve(file)); ; dir = dirname(dir)) {
    const stat = await lstat(dir);
    if (
      !stat.isDirectory() ||
      ![0, process.getuid()].includes(stat.uid) ||
      (stat.mode & 0o022 && !(stat.uid === 0 && stat.mode & 0o1000))
    )
      invalid();
    if (dir === dirname(dir)) return;
  }
}

export async function signIsolatedEngine(file, pin, sign, verify) {
  await parents(file);
  const input = await snapshot(file);
  if (input.digest !== pin.sha256 || input.data.length !== pin.size) invalid();
  const dir = await mkdtemp(join(dirname(file), '.sign-'));
  const staged = join(dir, 'lumen');
  try {
    await writeFile(staged, input.data, { flag: 'wx', mode: 0o700 });
    if ((await snapshot(staged)).digest !== pin.sha256) invalid();
    await chmod(staged, 0o755);
    await sign(staged);
    const signed = await snapshot(staged);
    if ((signed.stat.mode & 0o7777) !== 0o755 || signed.digest === pin.sha256)
      invalid();
    await verify(staged);
    await parents(file);
    const current = await snapshot(file);
    if (
      current.digest !== input.digest ||
      current.stat.ino !== input.stat.ino ||
      current.stat.dev !== input.stat.dev ||
      current.stat.ctimeMs !== input.stat.ctimeMs ||
      (await snapshot(staged)).digest !== signed.digest
    )
      invalid();
    await rename(staged, file);
    if ((await snapshot(file)).digest !== signed.digest) invalid();
    return signed.digest;
  } finally {
    await rm(staged, { force: true });
    await rmdir(dir);
  }
}

/** Signs Lumen's engine in `app` and reads the code hash of the result. */
export async function signEngine(app, pin, own, { sign, exec, inspect }) {
  const path = join(app, 'Contents/Resources/lumen/lumen');
  const program = own.get(path);
  if (!program) throw new Error('Missing engine signing rule');
  let codeHash;
  const digest = await signIsolatedEngine(
    path,
    pin,
    (file) => sign(file, 'mach-o', program.entitlements, program.identifier),
    (file) => {
      exec('codesign', ['--verify', '--strict', file], 'mach-o');
      const details = inspect('codesign', ['-d', '--verbose=4', file], {
        encoding: 'utf8',
      });
      const hashes = details.stderr
        .split('\n')
        .filter((line) => line.startsWith('CDHash='));
      if (
        details.status !== 0 ||
        hashes.length !== 1 ||
        !/^CDHash=[a-f0-9]{40}$/.test(hashes[0])
      )
        throw new Error('Missing engine code identity');
      codeHash = hashes[0].slice(7);
    }
  );
  return { path, digest, codeHash };
}

/** The app checks its engine against these before every start. */
export function recordEngine(app, { digest, codeHash }, exec) {
  for (const [key, value] of [
    ['TuturuuuEngineCDHash', codeHash],
    ['TuturuuuEngineSHA256', digest],
  ])
    exec('/usr/bin/plutil', [
      '-insert',
      key,
      '-string',
      value,
      join(app, 'Contents/Info.plist'),
    ]);
}
