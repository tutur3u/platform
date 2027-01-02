// Usage: sign.mjs whole | sign
// `whole` puts the pinned engine into the app of the build job and reads all of
// it again, without credentials. `sign` signs and notarizes that app and writes
// the four files of a release. Nothing is published.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { unpackMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { withMacosSigning } from '../desktop-deployment/sign-macos.mjs';
import {
  ENGINE_ENTITLEMENTS,
  ENGINE_IDENTIFIER,
  ENTITLEMENTS,
  IDENTIFIER,
  PRODUCT,
} from '../desktop-nightly/app-info.mjs';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import {
  CHECKSUMS,
  checksums,
  describeFile,
  DISK_IMAGE,
  FEED,
  UPDATE,
  updateFeed,
} from '../desktop-nightly/release-files.mjs';
import { TEAM } from '../desktop-nightly/signature.mjs';
import { requestFrom } from './contract.mjs';
import { codeHashOf } from './engine-identity.mjs';
import { engine } from './engine.mjs';
import { inspect, sha256 } from './inspect.mjs';
import { pathsIn } from './transport.mjs';

const temp = process.env.RUNNER_TEMP;
if (!temp) throw new Error('CI runner required');
const paths = pathsIn(temp);
const request = requestFrom(process.env);
const folder = join(temp, 'bundle');
const app = join(folder, `${PRODUCT}.app`);
const run = (command, ...args) =>
  execFileSync(command, args, { stdio: 'inherit' });

async function whole() {
  const unpacked = await unpackMacosBundle(
    paths.unsigned,
    folder,
    process.env.BUNDLE_SHA256
  );
  if (unpacked !== app) throw new Error('The app has another name');
  await inspect(app, request, 'built');
  for (const name of [
    'Contents',
    'Contents/Resources',
    'Contents/Resources/lumen',
  ])
    if (!lstatSync(join(app, name)).isDirectory())
      throw new Error('The place of the engine is no folder');
  const program = readFileSync(paths.engine);
  if (sha256(program) !== engine.sha256)
    throw new Error('This is not the pinned engine of Lumen');
  writeFileSync(join(app, ENGINE), program, { flag: 'wx', mode: 0o755 });
  await inspect(app, request, 'whole');
}

/**
 * The app compares its engine with these two before each start, and its own
 * signature covers them. So they come after the engine is signed and before the
 * app is.
 */
function recordEngine() {
  const program = readFileSync(join(app, ENGINE));
  for (const [key, value] of Object.entries({
    TuturuuuEngineSHA256: sha256(program),
    TuturuuuEngineCDHash: codeHashOf(app),
  }))
    run(
      ...['plutil', '-insert', key, '-string', value],
      join(app, 'Contents/Info.plist')
    );
}

async function sign() {
  if (process.env.APPLE_TEAM_ID !== TEAM)
    throw new Error('This is the team of somebody else');
  // Read again, because this step is the first one with the credentials.
  const before = await inspect(app, request, 'whole');
  mkdirSync(paths.release, { mode: 0o700 });
  await withMacosSigning(async ({ signStandaloneApp, notarize, stapleApp }) => {
    await signStandaloneApp(app, {
      identifier: IDENTIFIER,
      entitlements: ENTITLEMENTS,
      afterNestedSigning: recordEngine,
      programs: {
        [ENGINE]: {
          identifier: ENGINE_IDENTIFIER,
          entitlements: ENGINE_ENTITLEMENTS,
        },
      },
    });
    console.log(
      'Checking the signatures of the app, its helpers and the engine'
    );
    // Signing may change the signature of the engine and nothing in it.
    assert.equal(await inspect(app, request, 'signed'), before);
    const stage = join(temp, 'image');
    mkdirSync(stage);
    run('ditto', app, join(stage, `${PRODUCT}.app`));
    symlinkSync('/Applications', join(stage, 'Applications'));
    const image = join(paths.release, DISK_IMAGE);
    run(
      'hdiutil',
      'create',
      '-volname',
      PRODUCT,
      '-srcfolder',
      stage,
      '-format',
      'UDZO',
      image
    );
    rmSync(stage, { recursive: true });
    await notarize(image);
    stapleApp(app);
    run('ditto', '-c', '-k', '--keepParent', app, join(paths.release, UPDATE));
  });
  const feed = updateFeed(
    request.version,
    new Date().toISOString(),
    await describeFile(join(paths.release, UPDATE))
  );
  writeFileSync(
    join(paths.release, FEED),
    `${JSON.stringify(feed, null, 2)}\n`
  );
  writeFileSync(
    join(paths.release, CHECKSUMS),
    await checksums(paths.release),
    { flag: 'wx' }
  );
}

const modes = { whole, sign };
const mode = process.argv[2];
if (!Object.hasOwn(modes, mode ?? '')) throw new Error('Unknown stage');
await modes[mode]();
console.log(`PASS ${mode}`);
