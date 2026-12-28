import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  lstatSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
} from 'node:fs';
import { join } from 'node:path';
import { unpackMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { withMacosSigning } from '../desktop-deployment/sign-macos.mjs';
import { hash, inspect, inspectionFailure } from './ci-audit.mjs';
import {
  ENGINE_ENTITLEMENTS,
  ENGINE_IDENTIFIER,
  ENTITLEMENTS,
  IDENTIFIER,
  PRODUCT,
} from './verify/app-info.mjs';
import { engine } from './ci-pin.mjs';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { assertFiles, ENGINE } from './verify/contents.mjs';
import { embed, signingInput } from './driver/bundle.mjs';
import { readPlain } from './driver/release.mjs';
import { DEVICE, DEVICE_ID, verifyDeviceInput } from './native/device.mjs';
import { TEAM } from './verify/signature.mjs';
import {
  AGE,
  AGE_ENTITLEMENTS,
  AGE_ID,
  embedReceiver,
  enabled,
} from './receiver-material.mjs';

const temp = process.env.RUNNER_TEMP;
const folder = join(temp, 'bundle');
const app = join(folder, PRODUCT + '.app');
const stage = process.argv[2];
const signingStages = new Set([
  'private-input-preparation',
  'private-input-ownership',
  'keychain-create',
  'keychain-settings',
  'keychain-unlock',
  'certificate-import',
  'keychain-partition',
  'signing-identity-preflight',
  'keychain-search-list',
  'keychain-cleanup',
  'keychain-command',
  'signature-verification',
  'artifact-signing',
  'notarization',
  'ticket-stapling',
  'gatekeeper-assessment',
  'signing-command',
  'standalone-signing-input',
  'signing-team-verification',
  'signed-entitlements-verification',
  'developer-id-profile',
  'keychain-search-list-restoration',
  'private-input-cleanup',
]);
let check = 'unpack';
try {
  if (stage === 'inspect') {
    const file = await unpackMacosBundle(
      join(temp, 'unsigned'),
      folder,
      process.env.BUNDLE_SHA256
    );
    renameSync(file, app);
    check = 'files';
    await auditBundle(app);
    await assertFiles(app, { withoutEngine: true });
    for (const name of [
      'Contents',
      'Contents/Resources',
      'Contents/Resources/lumen',
    ])
      assert.ok(lstatSync(join(app, name)).isDirectory());
    check = 'engine';
    const bytes = readPlain(join(temp, 'lumen'));
    assert.equal(bytes.length, engine.size);
    assert.equal(hash(bytes), engine.sha256);
    writeFileSync(join(app, ENGINE), bytes, { flag: 'wx', mode: 0o755 });
    check = 'computer-use';
    embed(app, join(temp, 'Tuturuuu Computer Use.app'));
    check = 'owner-receiver';
    const device = embedReceiver(
      app,
      join(temp, 'age/age'),
      process.env.CANARY_OWNER_PUBLIC_JSON
    );
    check = 'contents';
    await inspect(app, false);
    if (enabled)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        'device_sha256=' + device + '\n'
      );
  } else if (stage === 'sign') {
    check = 'signature';
    assert.equal(process.env.APPLE_TEAM_ID, TEAM);
    const digest = await inspect(app, false);
    if (enabled)
      verifyDeviceInput(join(app, DEVICE), process.env.CANARY_DEVICE_SHA256);
    const computerUse = signingInput(app);
    const image = join(temp, 'Canary.dmg');
    const zip = join(temp, 'Canary.zip');
    await withMacosSigning(
      async ({ signStandaloneApp, notarize, stapleApp }) => {
        await signStandaloneApp(app, {
          identifier: IDENTIFIER,
          ...(computerUse ? { computerUse } : {}),
          entitlements: ENTITLEMENTS,
          programs: {
            ...(enabled
              ? {
                  [DEVICE]: {
                    identifier: DEVICE_ID,
                    entitlements: AGE_ENTITLEMENTS,
                  },
                  [AGE]: { identifier: AGE_ID, entitlements: AGE_ENTITLEMENTS },
                }
              : {}),
            [ENGINE]: {
              identifier: ENGINE_IDENTIFIER,
              entitlements: ENGINE_ENTITLEMENTS,
            },
          },
        });
        signingInput(app, true);
        assert.equal(await inspect(app, true), digest);
        check = 'image';
        const dir = join(temp, 'image');
        mkdirSync(dir);
        execFileSync('/usr/bin/ditto', [app, join(dir, PRODUCT + '.app')]);
        execFileSync('/usr/bin/hdiutil', [
          'create',
          '-volname',
          PRODUCT,
          '-srcfolder',
          dir,
          '-format',
          'UDZO',
          image,
        ]);
        await notarize(image);
        stapleApp(app);
        signingInput(app, true);
        assert.equal(await inspect(app, true), digest);
      }
    );
    check = 'image';
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip]);
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      'sha256=' + hash(readFileSync(zip)) + '\n'
    );
  } else throw new Error('Unknown signing stage');
} catch (error) {
  const failure = /^macOS signing failed at ([a-z-]+)\b/u.exec(
    error?.message ?? ''
  )?.[1];
  console.error(
    inspectionFailure(error) ??
      (signingStages.has(failure)
        ? `macOS signing failed at ${failure}`
        : `Canary check failed at ${check}`)
  );
  process.exitCode = 1;
}
