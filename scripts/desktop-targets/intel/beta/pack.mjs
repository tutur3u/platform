import { record } from './record.mjs';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  packMacosBundle,
  unpackMacosBundle,
  UNSIGNED_BUNDLE,
} from '../../../desktop-deployment/macos-bundle.mjs';
import {
  checkRecipient,
  withAge,
  assertFile,
} from '../../../desktop-stable/transport.mjs';
import { approvedInputs, hash, image } from './approval.mjs';
import { inspect } from './inspect.mjs';
import { stampLicences } from './licences.mjs';

const env = process.env;
const temp = env.RUNNER_TEMP;
const folder = join(temp, 'unsigned');
const archive = join(folder, UNSIGNED_BUNDLE);
const release = join(temp, image);
const age = withAge({ age: join(temp, 'age/age') });
const output = (key, value) =>
  appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n');

function recipients() {
  return [
    checkRecipient(),
    readFileSync('scripts/desktop-canary/return.agepub', 'utf8'),
  ];
}

function tryLocks() {
  const plain = join(temp, 'intel.try');
  const locked = plain + '.age';
  writeFileSync(plain, 'made up\n', { flag: 'wx' });
  try {
    age.lock(recipients(), plain, locked);
    assert(statSync(locked).size > 0);
  } finally {
    rmSync(plain);
    rmSync(locked, { force: true });
  }
}

if (process.argv[2] === 'licences') {
  stampLicences('engine/lumen', 'dist/pages/assets/licences.js');
} else {
  approvedInputs();
  switch (process.argv[2]) {
    case 'pack': {
      tryLocks();
      const app = join(temp, 'beta/apps/desktop/app/release/mac/Tuturuuu.app');
      record(join(temp, 'beta/apps/desktop/app'), app);
      await inspect(app, false);
      const digest = await packMacosBundle(app, folder);
      const recipient = readFileSync(
        'scripts/desktop-canary/signing.agepub',
        'utf8'
      );
      age.lock([recipient], archive, join(temp, 'unsigned.age'));
      output('bundle', digest);
      appendFileSync(
        env.GITHUB_STEP_SUMMARY,
        'Unsigned Intel archive ' + digest + '\n'
      );
      break;
    }
    case 'decrypt': {
      mkdirSync(folder, { mode: 0o700 });
      age.open(
        env.CANARY_SIGNING_AGE_KEY,
        join(temp, 'incoming/unsigned.age'),
        archive
      );
      await assertFile(archive, env.BUNDLE_SHA256);
      break;
    }
    case 'inspect': {
      const app = await unpackMacosBundle(
        folder,
        join(temp, 'bundle'),
        env.BUNDLE_SHA256
      );
      await inspect(app, false);
      break;
    }
    case 'seal': {
      const locked = release + '.age';
      age.lock(recipients(), release, locked);
      output('image', hash(readFileSync(release)));
      output('cipher', hash(readFileSync(locked)));
      break;
    }
    case 'recover': {
      const locked = join(temp, 'incoming', image + '.age');
      await assertFile(locked, env.CIPHER_SHA256);
      age.open(env.STABLE_CHECK_AGE_KEY, locked, release);
      await assertFile(release, env.IMAGE_SHA256);
      break;
    }
    default:
      assert.fail('Unknown Intel package operation');
  }
}
