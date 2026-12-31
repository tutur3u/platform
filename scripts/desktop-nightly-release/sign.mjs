// Usage: sign.mjs whole | sign | verify
// `whole` puts the pinned engine into the app of the build job and reads all of
// it, without credentials. `sign` signs, notarizes and packs exactly that app.
// `verify` reads the finished zip and disk image on another Mac.
// None of them starts the app or runs any file of the reviewed commit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { TEAM } from '../desktop-canary/verify/signature.mjs';
import { unpackMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { withMacosSigning } from '../desktop-deployment/sign-macos.mjs';
import {
  codeHashOf,
  ENGINE,
  ENGINE_ENTITLEMENTS,
  ENTITLEMENTS,
  inspect,
} from './audit.mjs';
import { approvalText } from './approval.mjs';
import {
  assertApproval,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  PRODUCT,
  requestFrom,
  sha256,
} from './contract.mjs';
import { engine } from './engine-pin.mjs';

const temp = process.env.RUNNER_TEMP;
if (!temp) throw new Error('CI runner required');
const request = requestFrom(process.env);
const app = join(temp, 'bundle', `${PRODUCT}.app`);
const run = (command, ...args) =>
  execFileSync(command, args, { stdio: 'pipe' });

/** The app compares its engine with these before each start. */
function recordEngine() {
  const program = join(app, ENGINE);
  for (const [key, value] of Object.entries({
    TuturuuuEngineSHA256: sha256(readFileSync(program)),
    TuturuuuEngineCDHash: codeHashOf(program),
  }))
    run(
      '/usr/bin/plutil',
      '-insert',
      key,
      '-string',
      value,
      join(app, 'Contents/Info.plist')
    );
}

async function whole() {
  const unpacked = await unpackMacosBundle(
    join(temp, 'unsigned'),
    join(temp, 'bundle'),
    process.env.BUNDLE_SHA256
  );
  renameSync(unpacked, app);
  await inspect(app, request, 'built');
  for (const name of [
    'Contents',
    'Contents/Resources',
    'Contents/Resources/lumen',
  ])
    assert.ok(lstatSync(join(app, name)).isDirectory());
  const program = readFileSync(join(temp, 'lumen'));
  assert.equal(sha256(program), engine.sha256);
  writeFileSync(join(app, ENGINE), program, { flag: 'wx', mode: 0o755 });
  await inspect(app, request, 'whole');
}

async function sign() {
  assert.equal(process.env.APPLE_TEAM_ID, TEAM, 'Another team');
  assertApproval(approvalText(request), request);
  // Read again, because this step is the first one with the credentials.
  const archive = await inspect(app, request, 'whole');
  await withMacosSigning(async ({ signStandaloneApp, notarize, stapleApp }) => {
    await signStandaloneApp(app, {
      identifier: IDENTIFIER,
      entitlements: ENTITLEMENTS,
      // The engine has its signature then, and the app gets its own next.
      afterNestedSigning: recordEngine,
      programs: {
        [ENGINE]: {
          identifier: ENGINE_IDENTIFIER,
          entitlements: ENGINE_ENTITLEMENTS,
        },
      },
    });
    assert.equal(await inspect(app, request, 'signed'), archive);
    // Apple checks the disk image, and with it the app. The app gets a ticket of
    // its own for the zip, which can't carry one.
    const stage = join(temp, 'image');
    mkdirSync(stage);
    run('/usr/bin/ditto', app, join(stage, `${PRODUCT}.app`));
    symlinkSync('/Applications', join(stage, 'Applications'));
    const image = join(temp, 'Nightly.dmg');
    run(
      '/usr/bin/hdiutil',
      'create',
      '-volname',
      PRODUCT,
      '-srcfolder',
      stage,
      '-format',
      'UDZO',
      image
    );
    await notarize(image);
    stapleApp(app);
    assert.equal(await inspect(app, request, 'signed'), archive);
  });
  run(
    '/usr/bin/ditto',
    '-c',
    '-k',
    '--keepParent',
    app,
    join(temp, 'Nightly.zip')
  );
}

/** The app in the image has no ticket of its own: the image carries it. */
async function verifyImage() {
  const image = join(temp, 'Nightly.dmg');
  run('/usr/bin/xcrun', 'stapler', 'validate', image);
  run(
    ...['/usr/sbin/spctl', '--assess', '--type', 'open'],
    ...['--context', 'context:primary-signature', image]
  );
  const mount = mkdtempSync(join(temp, 'mount-'));
  const how = ['-readonly', '-nobrowse', '-mountpoint', mount];
  run('/usr/bin/hdiutil', 'attach', ...how, image);
  try {
    assert.deepEqual(
      readdirSync(mount)
        .filter((name) => !name.startsWith('.'))
        .sort(),
      ['Applications', `${PRODUCT}.app`]
    );
    assert.equal(readlinkSync(join(mount, 'Applications')), '/Applications');
    const inside = join(mount, `${PRODUCT}.app`);
    const archive = await inspect(inside, request, 'signed');
    run('/usr/sbin/spctl', '--assess', '--type', 'execute', inside);
    return archive;
  } finally {
    run('/usr/bin/hdiutil', 'detach', mount);
  }
}

async function verify() {
  mkdirSync(join(temp, 'bundle'));
  run(
    '/usr/bin/ditto',
    '-x',
    '-k',
    join(temp, 'Nightly.zip'),
    join(temp, 'bundle')
  );
  const archive = await inspect(app, request, 'signed');
  run('/usr/bin/xcrun', 'stapler', 'validate', app);
  run('/usr/sbin/spctl', '--assess', '--type', 'execute', app);
  assert.equal(await verifyImage(), archive, 'The image holds another app');
}
const MODES = { whole, sign, verify };
const mode = process.argv[2];
if (!Object.hasOwn(MODES, mode ?? '')) throw new Error('Unknown stage');
await MODES[mode]();
console.log(`PASS ${mode}`);
