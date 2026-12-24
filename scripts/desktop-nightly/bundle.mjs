import { execFileSync } from 'node:child_process';
import { appendFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { assertInfo, readInfo } from './app-info.mjs';
import { assertContents, assertFiles } from './contents.mjs';
import { assertEngine } from './engine.mjs';

// The build job has no credentials. The signing job accepts only this digest.
const [built, output] = process.argv.slice(2).map((path) => resolve(path));
if (!built || !output || !process.env.RUNNER_TEMP || !process.env.GITHUB_OUTPUT)
  throw new Error('An app, an output folder and a CI runner are required');

// The shared packer accepts this folder name; signing restores the real one.
const transit = join(process.env.RUNNER_TEMP, 'desktop-nightly-transit');
await mkdir(transit);
const app = join(transit, 'Tuturuuu.app');
execFileSync('/usr/bin/ditto', [built, app]);

// electron-builder always allows plain HTTP. Only the updater would use it.
execFileSync('/usr/bin/plutil', [
  '-replace',
  'NSAppTransportSecurity',
  '-json',
  '{"NSAllowsArbitraryLoads":false}',
  join(app, 'Contents/Info.plist'),
]);
assertInfo(readInfo(app));
await auditBundle(app);
await assertContents(app);
await assertFiles(app);
await assertEngine(app);
const sha256 = await packMacosBundle(app, output);
await appendFile(process.env.GITHUB_OUTPUT, `sha256=${sha256}\n`);
