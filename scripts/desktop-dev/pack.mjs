// Usage: pack.mjs APP
// Ends the job that has no credentials: closes the plain connections that the
// packager leaves open, takes out the sample app of Electron, reads the app and
// packs it with its checksum.
import { execFileSync } from 'node:child_process';
import { appendFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { readInfo } from '../desktop-canary/verify/app-info.mjs';
import { inspect } from './audit.mjs';
import { requestFrom } from './contract.mjs';

const temp = process.env.RUNNER_TEMP;
if (!temp || !process.env.GITHUB_OUTPUT) throw new Error('CI runner required');
const [app] = process.argv.slice(2);
const {
  ElectronAsarIntegrity: { 'Resources/default_app.asar': sample, ...sums },
} = readInfo(app);
if (!sample) throw new Error('The sample app of Electron is not there');
unlinkSync(join(app, 'Contents/Resources/default_app.asar'));
for (const [key, value] of Object.entries({
  ElectronAsarIntegrity: sums,
  NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
}))
  execFileSync(
    '/usr/bin/plutil',
    [
      '-replace',
      key,
      '-json',
      JSON.stringify(value),
      join(app, 'Contents/Info.plist'),
    ],
    { stdio: 'pipe' }
  );
await inspect(app, requestFrom(process.env), 'built');
// The shared packer knows the app by this name. The signer gives it its own back.
const plain = join(temp, 'Tuturuuu.app');
renameSync(app, plain);
const digest = await packMacosBundle(plain, join(temp, 'unsigned'));
appendFileSync(process.env.GITHUB_OUTPUT, `sha256=${digest}\n`);
console.log('PASS pack');
