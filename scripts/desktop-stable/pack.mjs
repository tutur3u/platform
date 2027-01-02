// Usage: pack.mjs APP
// Reads the app that the build job made and packs it for the signing job, which
// accepts only this digest. The app has no engine and no signature yet.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { requestFrom } from './contract.mjs';
import { engine } from './engine.mjs';
import { inspect } from './inspect.mjs';
import { checkApp, readApp } from './licence-check.mjs';
import { partOf } from './transport.mjs';

const { RUNNER_TEMP: temp, GITHUB_OUTPUT: output } = process.env;
const [given, ...rest] = process.argv.slice(2);
if (!given || rest.length || !temp || !output)
  throw new Error('An app and a CI runner are required');
const app = resolve(given);

// electron-builder always allows plain HTTP. Only the updater would use it.
execFileSync('/usr/bin/plutil', [
  '-replace',
  'NSAppTransportSecurity',
  '-json',
  '{"NSAllowsArbitraryLoads":false}',
  join(app, 'Contents/Info.plist'),
]);
await inspect(app, requestFrom(process.env), 'built');
// The list of licences names the engine already, so this stops before a signing.
checkApp(readApp(app, engine.sha256));
// `ci-transport.mjs unsigned` encrypts the file in exactly this folder.
const folder = join(temp, 'unsigned');
mkdirSync(folder, { mode: 0o700 });
const digest = await packMacosBundle(app, folder);
// Both parts of a run write their own names.
appendFileSync(output, `${partOf(process.env)}=${digest}\n`);
