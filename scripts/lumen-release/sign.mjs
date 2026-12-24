import { execFileSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { unpackMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { withMacosSigning } from '../desktop-deployment/sign-macos.mjs';
import {
  DISK_IMAGE,
  digest,
  UPDATE,
  updateFeed,
  writeChecksums,
} from './release-files.mjs';
import { MAC_PROGRAM, readStandalone } from './standalone.mjs';

const temp = process.env.RUNNER_TEMP;
const version = process.env.LUMEN_VERSION;
if (!temp || !version) throw new Error('CI runner and version required');
const run = (command, args) =>
  execFileSync(command, args, { stdio: 'inherit' });

const app = await unpackMacosBundle(
  join(temp, 'lumen-unsigned-macos'),
  join(temp, 'lumen-bundle'),
  process.env.LUMEN_BUNDLE_SHA256,
  execFileSync,
  'Lumen'
);
await auditBundle(app);
const packaged = join(app, 'Contents/Resources/app');
if (
  JSON.parse(await readFile(join(packaged, 'package.json'), 'utf8')).version !==
  version
)
  throw new Error('The app has another version');

const output = join(temp, 'lumen-release');
await mkdir(output);
const standalone = join(temp, 'lumen-unsigned-standalone');
const { sums } = await readStandalone(standalone);
if (sums !== process.env.LUMEN_STANDALONE_SUMS)
  throw new Error('The programs differ from the build job');
if (
  (await digest(join(packaged, MAC_PROGRAM))) !==
  (await digest(join(standalone, MAC_PROGRAM)))
)
  throw new Error('The app holds another program');
for (const name of await readdir(standalone))
  // The signed app's own executable and new checksums replace these two.
  if (name !== 'lumen-darwin-arm64' && name !== 'SHA256SUMS')
    await copyFile(join(standalone, name), join(output, name));

await withMacosSigning(async ({ signStandaloneApp, notarize, stapleApp }) => {
  await signStandaloneApp(app, {
    identifier: 'com.tuturuuu.lumen',
    entitlements: join(import.meta.dirname, 'entitlements.plist'),
  });
  const stage = join(temp, 'lumen-dmg');
  await mkdir(stage);
  run('ditto', [app, join(stage, 'Lumen.app')]);
  await symlink('/Applications', join(stage, 'Applications'));
  const image = join(output, DISK_IMAGE);
  run('hdiutil', [
    'create',
    '-volname',
    'Lumen',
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
  await copyFile(
    join(packaged, 'lumen-darwin-arm64'),
    join(output, 'lumen-darwin-arm64')
  );
});
await writeFile(
  join(output, 'releases.json'),
  `${JSON.stringify(updateFeed(version, new Date().toISOString()), null, 2)}\n`
);
await writeChecksums(output);
