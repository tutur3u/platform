// Usage: verify.mjs RELEASE_FOLDER NEW_FOLDER
// Checks finished release files as a person's Mac would, without credentials.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  assertInfo,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  PRODUCT,
  readInfo,
} from './app-info.mjs';
import { assertContents, assertFiles, ENGINE } from './contents.mjs';
import { CHECKSUMS, checksums, DISK_IMAGE, UPDATE } from './release-files.mjs';
import { assertRequirement, assertSignatures, TEAM } from './signature.mjs';

const [release, output] = process.argv.slice(2).map((path) => resolve(path));
if (!output) throw new Error('A release folder and a new folder are required');
const run = (command, ...args) =>
  execFileSync(command, args, { stdio: 'inherit' });

if (
  (await readFile(join(release, CHECKSUMS), 'utf8')) !==
  (await checksums(release))
)
  throw new Error('The files differ from their checksums');

const image = join(release, DISK_IMAGE);
const mount = join(output, 'mount');
for (const path of [output, mount, join(output, 'image'), join(output, 'zip')])
  await mkdir(path);
run('xcrun', 'stapler', 'validate', image);
const name = `${PRODUCT}.app`;
run('hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', mount, image);
try {
  run('ditto', join(mount, name), join(output, 'image', name));
} finally {
  run('hdiutil', 'detach', mount);
}
run('ditto', '-x', '-k', join(release, UPDATE), join(output, 'zip'));

for (const folder of ['image', 'zip']) {
  const app = join(output, folder, name);
  assertInfo(readInfo(app));
  run('codesign', '--verify', '--deep', '--strict', app);
  await assertContents(app);
  await assertFiles(app);
  await assertSignatures(app, TEAM);
  for (const [path, identifier] of [
    [app, IDENTIFIER],
    [join(app, ENGINE), ENGINE_IDENTIFIER],
  ]) {
    const requirement = spawnSync('codesign', ['-d', '-r-', path], {
      encoding: 'utf8',
    });
    assertRequirement(requirement.stdout, TEAM, identifier);
  }
  run('spctl', '--assess', '--type', 'execute', '--verbose=2', app);
}
// The app in the image has no ticket of its own; the image carries it.
run('xcrun', 'stapler', 'validate', join(output, 'zip', name));
console.log('PASS the disk image and the update hold the signed app');
