// Usage: transport.mjs engine | lock-unsigned | open-unsigned | lock-signed
// The repository is public, and so are the artifacts of its runs. So an app
// leaves a Mac only encrypted. The step with the key starts `age` and nothing
// else, and the key goes in as input: into no file and no argument.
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

/**
 * The encrypted copy holds one line about the engine, and then the program. The
 * line has to agree, but only the pinned size and checksum decide.
 */
export function engineIn(frame, pin = engine) {
  const end = frame.indexOf(10);
  if (end < 1 || end > 16384) throw new Error('No line about the engine');
  const record = JSON.parse(frame.subarray(0, end).toString('utf8'));
  for (const key of ['commit', 'sha256', 'size', 'target'])
    if (record[key] !== pin[key]) throw new Error('This is another engine');
  const program = frame.subarray(end + 1);
  if (program.length !== pin.size || sha256(program) !== pin.sha256)
    throw new Error('This is another engine');
  return program;
}

const MODES = {
  async engine() {
    const response = await fetch(engineUrl(process.env.DEV_ENGINE_URL), {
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
    writeFileSync(at('lumen'), engineIn(readFileSync(at('engine.frame'))), {
      flag: 'wx',
      mode: 0o600,
    });
    mkdirSync(at('unsigned'), { mode: 0o700 });
    open(at('incoming/unsigned.age'), at('unsigned', UNSIGNED_BUNDLE));
    // Exactly the package of the build job of this run.
    assertFile(at('unsigned', UNSIGNED_BUNDLE), process.env.BUNDLE_SHA256);
  },
  'lock-signed'() {
    const zip = at('Dev.zip');
    mkdirSync(at('sealed'), { mode: 0o700 });
    age(['-r', to('return'), '-o', at('sealed/Dev.zip.age'), zip]);
    for (const [name, path] of [
      ['zip_sha256', zip],
      ['cipher_sha256', at('sealed/Dev.zip.age')],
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
    console.error(`Dev transfer failed: ${mode}`);
    process.exitCode = 1;
  }
}
