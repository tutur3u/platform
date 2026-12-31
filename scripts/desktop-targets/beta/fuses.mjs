import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const app = createRequire(join(process.cwd(), 'package.json'));
const builder = createRequire(app.resolve('electron-builder'));
const dependency = createRequire(builder.resolve('app-builder-lib'));
const { getCurrentFuseWire, FuseV1Options, FuseVersion } =
  dependency('@electron/fuses');
const wire = await getCurrentFuseWire(process.argv[2]);
assert.equal(wire.version, FuseVersion.V1);
for (const [index, value] of Object.entries(wire)) {
  if (index === 'version') continue;
  console.log(
    'Installed fuse',
    FuseV1Options[index] ?? index,
    value === 49 ? 'enabled' : value === 48 ? 'disabled' : value
  );
}
if (process.platform === 'win32')
  assert.equal(wire[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], 49);
for (const name of ['EnableCookieEncryption', 'OnlyLoadAppFromAsar']) {
  assert.equal(wire[FuseV1Options[name]], 49, 'Required fuse off: ' + name);
}
for (const name of [
  'RunAsNode',
  'EnableNodeOptionsEnvironmentVariable',
  'EnableNodeCliInspectArguments',
]) {
  assert.equal(
    wire[FuseV1Options[name]],
    48,
    'Unexpected enabled fuse: ' + name
  );
}
