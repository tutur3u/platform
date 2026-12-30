// Usage: open.mjs fetch | open | check, on a hosted Mac only.
// The two encrypted apps. Only `fetch` gets the addresses, only `open` the key.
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
import { engineUrl } from '../desktop-canary/ci-transport.mjs';
import { PATHS, run, runWith } from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import {
  IDENTIFIER,
  PRODUCT,
  readInfo,
} from '../desktop-canary/verify/app-info.mjs';
import { assertSignatures, TEAM } from '../desktop-canary/verify/signature.mjs';
import { step } from './report.mjs';

const E = process.env;
const MOST = 512 * 1024 * 1024;
const RULE = `=anchor apple generic and identifier "${IDENTIFIER}" and certificate leaf[subject.OU] = "${TEAM}" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;
const SIDES = [
  { side: 'before', address: 'CANARY_CHECK_BEFORE_URL', prefix: 'BEFORE' },
  { side: 'after', address: 'CANARY_CHECK_APP_URL', prefix: 'AFTER' },
];
const files = (side) => ({
  cipher: join(PATHS.root, `${side}.zip.age`),
  zip: join(PATHS.root, `${side}.zip`),
  opened: join(PATHS.root, `${side}-app`),
});

function given(name, form) {
  const value = E[name] ?? '';
  if (!form.test(value))
    throw new Stop(NOT_TESTED, `the input ${name} has no such form`);
  return value;
}
async function assertSum(file, expected, what) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  if (hash.digest('hex') !== expected)
    throw new Stop(RED, `${what} is another file than the one that was named`);
}

const MODES = {
  // One side each, so a step has only its own address.
  async fetch() {
    mkdirSync(PATHS.root, { recursive: true });
    const one = SIDES.filter(({ side }) => side === process.argv[3]);
    if (!one.length) throw new Stop(NOT_TESTED, 'there is no such side');
    for (const { side, address, prefix } of one) {
      const sum = given(`${prefix}_CIPHER_SHA256`, /^[0-9a-f]{64}$/u);
      const response = await fetch(engineUrl(E[address]), {
        redirect: 'error',
        signal: AbortSignal.timeout(180_000),
      });
      if (response.status !== 200 || !response.body)
        throw new Stop(NOT_TESTED, `the ${side} archive is not there`);
      let size = 0;
      await pipeline(
        response.body,
        async function* (parts) {
          for await (const part of parts) {
            size += part.length;
            if (size > MOST)
              throw new Stop(RED, `the ${side} archive is too large`);
            yield part;
          }
        },
        createWriteStream(files(side).cipher, { flags: 'wx', mode: 0o600 })
      );
      await assertSum(files(side).cipher, sum, `the ${side} archive`);
    }
  },
  open() {
    const key = E.CANARY_CHECK_AGE_KEY?.trim();
    delete E.CANARY_CHECK_AGE_KEY;
    if (!key) throw new Stop(NOT_TESTED, 'there is no key');
    for (const { side } of SIDES) {
      const { cipher, zip } = files(side);
      // By its input only: no file, no argument and no variable has the key.
      runWith(`${key}\n`, PATHS.age, '-d', '-i', '-', '-o', zip, cipher);
    }
  },
  async check() {
    const builds = [];
    for (const { side, prefix } of SIDES) {
      const sum = given(`${prefix}_ZIP_SHA256`, /^[0-9a-f]{64}$/u);
      const build = given(`${prefix}_BUILD`, /^[1-9]\d{0,5}$/u);
      const commit = given(`${prefix}_COMMIT`, /^[0-9a-f]{40}$/u);
      const { zip, opened } = files(side);
      await assertSum(zip, sum, `the opened ${side} archive`);
      mkdirSync(opened);
      run('ditto', '-x', '-k', zip, opened);
      rmSync(zip);
      const app = join(opened, `${PRODUCT}.app`);
      try {
        run('codesign', '--verify', '--deep', '--strict', '-R', RULE, app);
        await assertSignatures(app, TEAM);
      } catch {
        throw new Stop(RED, `the signature of the ${side} app is wrong`);
      }
      if (readInfo(app).TuturuuuBuild !== build)
        throw new Stop(RED, `the ${side} app has another build number`);
      if (
        !readFileSync(join(app, 'Contents/Resources/app.asar')).includes(commit)
      )
        throw new Stop(RED, `the ${side} app was built from another commit`);
      builds.push(Number(build));
    }
    if (builds[1] <= builds[0])
      throw new Stop(NOT_TESTED, 'the after build is not newer');
  },
};

const mode = process.argv[2];
await step(`archives ${mode}`, MODES[mode], { isSecret: true });
