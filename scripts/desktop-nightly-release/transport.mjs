// Usage: transport.mjs engine | lock-unsigned | open-unsigned | lock-signed
// The repository is public, and so are the artifacts of its runs. So an app
// leaves a Mac only encrypted. The step with the key starts `age` and nothing
// else, and the key goes in as input: into no file and no argument.
import { checkRecipient } from '../desktop-stable/transport.mjs';
import { engineIn } from '../desktop-dev/transport.mjs';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { engineUrl, recipient } from '../desktop-canary/ci-transport.mjs';
import { UNSIGNED_BUNDLE } from '../desktop-deployment/macos-bundle.mjs';
import { sha256 } from './contract.mjs';
import { encryptedEngine, engine } from './engine-pin.mjs';

const temp = process.env.RUNNER_TEMP;
const at = (...names) => join(temp, ...names);
const folder = join(import.meta.dirname, '../desktop-canary');
const to = (name) =>
  recipient(readFileSync(join(folder, `${name}.agepub`), 'utf8'));
const age = (args, input) =>
  execFileSync(at('age/age'), args, {
    env: { PATH: '/usr/bin:/bin' },
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 300_000,
  });

function assertFile(path, sum, size) {
  if (!/^[a-f0-9]{64}$/u.test(sum ?? '')) throw new Error('No checksum');
  if (size !== undefined && statSync(path).size !== size)
    throw new Error('A file has another size');
  if (sha256(readFileSync(path)) !== sum)
    throw new Error('A file is another one');
}

function seal(from, into) {
  const signing = to('signing');
  const returning = to('return');
  const check = checkRecipient();
  if (new Set([signing, returning, check]).size !== 3)
    throw new Error('Expected separate keys');
  age(['-r', returning, '-r', check, '-o', into, from]);
}

/** What people download. Both travel in one encrypted file, the zip first. */
export const FINISHED = ['Nightly.zip', 'Nightly.dmg'];
export function packFinished(folder, into) {
  execFileSync('/usr/bin/tar', ['-cf', into, '-C', folder, ...FINISHED], {
    env: { PATH: '/usr/bin:/bin', COPYFILE_DISABLE: '1' },
    stdio: 'pipe',
  });
}
/** Refuses anything but exactly these two plain files, before it writes one. */
export function openFinished(from, folder) {
  const tar = (...args) =>
    execFileSync('/usr/bin/tar', args, { encoding: 'utf8', stdio: 'pipe' });
  const rows = tar('-tvf', from).trimEnd().split('\n');
  if (
    tar('-tf', from) !== FINISHED.map((name) => `${name}\n`).join('') ||
    rows.some((row) => !row.startsWith('-') || / link to /u.test(row))
  )
    throw new Error('Expected the zip and the disk image');
  tar('-xkf', from, '-C', folder, ...FINISHED);
}

const MODES = {
  'try-locks'() {
    writeFileSync(at('nightly.try'), 'sample', { flag: 'wx' });
    seal(at('nightly.try'), at('nightly.try.age'));
  },
  async engine() {
    const response = await fetch(engineUrl(process.env.NIGHTLY_ENGINE_URL), {
      redirect: 'error',
      signal: AbortSignal.timeout(300_000),
    });
    if (
      response.status !== 200 ||
      Number(response.headers.get('content-length')) !== encryptedEngine.size
    )
      throw new Error('Engine unavailable');
    writeFileSync(at('engine.age'), Buffer.from(await response.arrayBuffer()), {
      flag: 'wx',
      mode: 0o600,
    });
    assertFile(at('engine.age'), encryptedEngine.sha256, encryptedEngine.size);
  },
  'lock-unsigned'() {
    age([
      '-r',
      to('signing'),
      '-o',
      at('unsigned.age'),
      at('unsigned', UNSIGNED_BUNDLE),
    ]);
  },
  'open-unsigned'() {
    const key = process.env.CANARY_SIGNING_AGE_KEY;
    delete process.env.CANARY_SIGNING_AGE_KEY;
    if (!key?.trim()) throw new Error('The key is not there');
    const open = (from, into) =>
      age(['-d', '-i', '-', '-o', into, from], `${key.trim()}\n`);
    assertFile(at('engine.age'), encryptedEngine.sha256, encryptedEngine.size);
    open(at('engine.age'), at('engine.frame'));
    writeFileSync(
      at('lumen'),
      engineIn(readFileSync(at('engine.frame')), engine),
      {
        flag: 'wx',
        mode: 0o600,
      }
    );
    mkdirSync(at('unsigned'), { mode: 0o700 });
    open(at('incoming/unsigned.age'), at('unsigned', UNSIGNED_BUNDLE));
    // Exactly the package of the build job of this run.
    assertFile(at('unsigned', UNSIGNED_BUNDLE), process.env.BUNDLE_SHA256);
  },
  recover() {
    const locked = at('incoming/Nightly.zip.age');
    assertFile(locked, process.env.CIPHER_SHA256);
    const key = process.env.STABLE_CHECK_AGE_KEY;
    delete process.env.STABLE_CHECK_AGE_KEY;
    if (!key?.trim()) throw new Error('Missing check key');
    age(['-d', '-i', '-', '-o', at('Nightly.tar'), locked], key.trim() + '\n');
    openFinished(at('Nightly.tar'), temp);
    assertFile(at('Nightly.zip'), process.env.ZIP_SHA256);
    if (process.env.DMG_SHA256)
      assertFile(at('Nightly.dmg'), process.env.DMG_SHA256);
  },
  'lock-signed'() {
    const zip = at('Nightly.zip');
    mkdirSync(at('sealed'), { mode: 0o700 });
    packFinished(temp, at('Nightly.tar'));
    // The workflow of the approved commit knows the sealed file by this name.
    seal(at('Nightly.tar'), at('sealed/Nightly.zip.age'));
    for (const [name, path] of [
      ['zip_sha256', zip],
      ['dmg_sha256', at('Nightly.dmg')],
      ['cipher_sha256', at('sealed/Nightly.zip.age')],
    ])
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `${name}=${sha256(readFileSync(path))}\n`
      );
  },
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const mode = process.argv[2];
  if (!temp || !Object.hasOwn(MODES, mode ?? ''))
    throw new Error('Unknown transfer, or no CI runner');
  try {
    await MODES[mode]();
    console.log(`PASS ${mode}`);
  } catch {
    // An error of `age` or of the download could hold paths, or the address.
    console.error(`Nightly transfer failed: ${mode}`);
    process.exitCode = 1;
  }
}
