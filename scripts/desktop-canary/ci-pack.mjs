import { execFileSync } from 'node:child_process';
import { appendFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { inspectBeforeUpload, inspectionFailure } from './ci-audit.mjs';
import { manifest } from './ci-pin.mjs';
import { PRODUCT } from './verify/app-info.mjs';

const temp = process.env.RUNNER_TEMP;
if (!temp || !process.env.GITHUB_OUTPUT)
  throw new Error('A CI runner and output file are required');
const app = join(
  temp,
  'canary/apps/desktop/app/release/mac-arm64',
  PRODUCT + '.app'
);
let stage = 'transport-policy';
try {
  // Replace the entire Electron policy, including its local HTTP exceptions.
  execFileSync(
    '/usr/bin/plutil',
    [
      '-replace',
      'NSAppTransportSecurity',
      '-json',
      '{"NSAllowsArbitraryLoads":false}',
      join(app, 'Contents/Info.plist'),
    ],
    { stdio: 'pipe' }
  );
  stage = 'inspection';
  await inspectBeforeUpload(app);
  stage = 'pack';
  const transport = join(temp, 'Tuturuuu.app');
  renameSync(app, transport);
  const digest = await packMacosBundle(transport, join(temp, 'unsigned'));
  const size = statSync(
    join(temp, 'unsigned/Tuturuuu-macos-unsigned.tar')
  ).size;
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    'manifest=' + manifest(size, digest) + '\n'
  );
  appendFileSync(process.env.GITHUB_OUTPUT, 'size=' + size + '\n');
  appendFileSync(process.env.GITHUB_OUTPUT, 'sha256=' + digest + '\n');
} catch (error) {
  console.error(inspectionFailure(error) ?? 'Canary check failed at ' + stage);
  process.exitCode = 1;
}
