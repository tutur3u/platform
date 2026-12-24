import { execFileSync } from 'node:child_process';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { unpackMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { withMacosSigning } from '../desktop-deployment/sign-macos.mjs';
import {
  assertInfo,
  ENGINE_ENTITLEMENTS,
  ENGINE_IDENTIFIER,
  ENTITLEMENTS,
  IDENTIFIER,
  PRODUCT,
  readInfo,
  VERSION,
} from './app-info.mjs';
import { assertContents, assertFiles, ENGINE } from './contents.mjs';
import { assertEngine } from './engine.mjs';
import {
  CHECKSUMS,
  checksums,
  describeFile,
  DISK_IMAGE,
  FEED,
  UPDATE,
  updateFeed,
} from './release-files.mjs';
import {
  assertEntitlementsFile,
  assertSignatures,
  TEAM,
} from './signature.mjs';

const temp = process.env.RUNNER_TEMP;
if (!temp) throw new Error('CI runner required');
const run = (command, args) =>
  execFileSync(command, args, { stdio: 'inherit' });

const bundle = join(temp, 'desktop-nightly-bundle');
const unpacked = await unpackMacosBundle(
  join(temp, 'desktop-nightly-unsigned'),
  bundle,
  process.env.NIGHTLY_BUNDLE_SHA256
);
const app = join(bundle, `${PRODUCT}.app`);
await rename(unpacked, app);
await auditBundle(app);
await assertContents(app);
await assertFiles(app);
await assertEngine(app);
assertInfo(readInfo(app));
assertEntitlementsFile();

const output = join(temp, 'desktop-nightly-release');
await mkdir(output);
await withMacosSigning(async ({ signStandaloneApp, notarize, stapleApp }) => {
  await signStandaloneApp(app, {
    identifier: IDENTIFIER,
    entitlements: ENTITLEMENTS,
    programs: {
      [ENGINE]: {
        identifier: ENGINE_IDENTIFIER,
        entitlements: ENGINE_ENTITLEMENTS,
      },
    },
  });
  // The signer reports only its own stages, so name this one first.
  console.log('Checking the app and helper signatures');
  await assertSignatures(app, TEAM);
  const stage = join(temp, 'desktop-nightly-dmg');
  await mkdir(stage);
  run('ditto', [app, join(stage, `${PRODUCT}.app`)]);
  await symlink('/Applications', join(stage, 'Applications'));
  const image = join(output, DISK_IMAGE);
  run('hdiutil', [
    'create',
    '-volname',
    PRODUCT,
    '-srcfolder',
    stage,
    '-format',
    'UDZO',
    image,
  ]);
  await rm(stage, { recursive: true });
  await notarize(image);
  stapleApp(app);
  run('ditto', ['-c', '-k', '--keepParent', app, join(output, UPDATE)]);
});
const feed = updateFeed(
  VERSION,
  new Date().toISOString(),
  await describeFile(join(output, UPDATE))
);
await writeFile(join(output, FEED), `${JSON.stringify(feed, null, 2)}\n`);
await writeFile(join(output, CHECKSUMS), await checksums(output), {
  flag: 'wx',
});
