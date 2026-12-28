// Usage: open.mjs hands | fetch | open | check
// Four steps, so that only `open` gets the key and only `fetch` the address.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { engineUrl } from '../ci-transport.mjs';
import { IDENTIFIER, PRODUCT, readInfo } from '../verify/app-info.mjs';
import { assertSignatures, TEAM } from '../verify/signature.mjs';
import { PATHS, run, runWith, step } from './mac.mjs';
import { NOT_TESTED, RED, Stop } from './words.mjs';

const E = process.env;
const MOST = 512 * 1024 * 1024;
const RULE = `=anchor apple generic and identifier "${IDENTIFIER}" and certificate leaf[subject.OU] = "${TEAM}" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;

function given(name, form) {
  const value = E[name] ?? '';
  if (!form.test(value)) throw new Stop(NOT_TESTED, `${name} has no such form`);
  return value;
}
async function assertSum(file, expected) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  if (hash.digest('hex') !== expected)
    throw new Stop(RED, 'This is another file than the one that was named');
}

const MODES = {
  hands() {
    mkdirSync(PATHS.shown, { recursive: true });
    const source = join(
      import.meta.dirname,
      '../../desktop-nightly/hands.swift'
    );
    // `swiftc` asks for the tools of this Mac, so it keeps the job's own PATH.
    execFileSync('swiftc', ['-O', source, '-o', PATHS.hands], {
      killSignal: 'SIGKILL',
      stdio: 'ignore',
      timeout: 120_000,
    });
  },
  async fetch() {
    const sum = given('CIPHER_SHA256', /^[0-9a-f]{64}$/u);
    const response = await fetch(engineUrl(E.CANARY_CHECK_APP_URL), {
      redirect: 'error',
      signal: AbortSignal.timeout(180_000),
    });
    if (response.status !== 200 || !response.body)
      throw new Stop(NOT_TESTED, 'The archive is not there');
    let size = 0;
    await pipeline(
      response.body,
      async function* (parts) {
        for await (const part of parts) {
          size += part.length;
          if (size > MOST) throw new Stop(RED, 'The archive is too large');
          yield part;
        }
      },
      createWriteStream(PATHS.cipher, { flags: 'wx', mode: 0o600 })
    );
    await assertSum(PATHS.cipher, sum);
  },
  open() {
    const key = E.CANARY_CHECK_AGE_KEY?.trim();
    delete E.CANARY_CHECK_AGE_KEY;
    if (!key) throw new Stop(NOT_TESTED, 'There is no key');
    // By its input only: no file, no argument and no variable has the key.
    runWith(
      `${key}\n`,
      PATHS.age,
      '-d',
      '-i',
      '-',
      '-o',
      PATHS.zip,
      PATHS.cipher
    );
  },
  async check() {
    const sum = given('ZIP_SHA256', /^[0-9a-f]{64}$/u);
    const build = given('BUILD', /^[1-9]\d{0,5}$/u);
    const commit = given('APP_COMMIT', /^[0-9a-f]{40}$/u);
    await assertSum(PATHS.zip, sum);
    mkdirSync(PATHS.opened);
    run('ditto', '-x', '-k', PATHS.zip, PATHS.opened);
    rmSync(PATHS.zip);
    const app = join(PATHS.opened, `${PRODUCT}.app`);
    try {
      run('codesign', '--verify', '--deep', '--strict', '-R', RULE, app);
      await assertSignatures(app, TEAM);
    } catch {
      throw new Stop(RED, 'The signature is wrong');
    }
    if (readInfo(app).TuturuuuBuild !== build)
      throw new Stop(RED, 'This is another build');
    if (
      !readFileSync(join(app, 'Contents/Resources/app.asar')).includes(commit)
    )
      throw new Stop(RED, 'This was built from another commit');
  },
};

const mode = process.argv[2];
// Nothing that a command or a request said is kept, and no picture.
await step(`archive ${mode}`, MODES[mode], { isSecret: true });
