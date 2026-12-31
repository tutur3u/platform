import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { withMacosSigning } from '../../../desktop-deployment/sign-macos.mjs';
import {
  IDENTIFIER,
  ENTITLEMENTS,
  ENGINE_IDENTIFIER,
  ENGINE_ENTITLEMENTS,
} from '../../../desktop-nightly/app-info.mjs';
import { approvedInputs, image } from './approval.mjs';
import { inspect } from './inspect.mjs';
import { ENGINE } from './contents.mjs';
import { TEAM } from './signatures.mjs';

approvedInputs();
assert.equal(process.env.APPLE_TEAM_ID, TEAM);
const temp = process.env.RUNNER_TEMP;
const app = join(temp, 'bundle/Tuturuuu.app');
await inspect(app, false);
await withMacosSigning(async ({ signStandaloneApp, notarize }) => {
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
  const signed = await inspect(app, true, null);
  appendFileSync(process.env.GITHUB_OUTPUT, 'engine=' + signed + '\n');
  const folder = join(temp, 'image');
  mkdirSync(folder, { mode: 0o700 });
  execFileSync('/usr/bin/ditto', [app, join(folder, 'Tuturuuu.app')]);
  symlinkSync('/Applications', join(folder, 'Applications'));
  const path = join(temp, image);
  execFileSync('/usr/bin/hdiutil', [
    'create',
    '-volname',
    'Tuturuuu',
    '-srcfolder',
    folder,
    '-format',
    'UDZO',
    path,
  ]);
  await notarize(path);
});
