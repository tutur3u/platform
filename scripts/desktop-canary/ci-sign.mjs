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
import { TEAM } from './verify/signature.mjs';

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
    check = 'contents';
    await inspect(app, false);
  } else if (stage === 'sign') {
    check = 'signature';
    assert.equal(process.env.APPLE_TEAM_ID, TEAM);
    const digest = await inspect(app, false);
    const computerUse = signingInput(app);
    const image = join(temp, 'Canary.dmg');
    const zip = join(temp, 'Canary.zip');
    let signedEngine;
    await withMacosSigning(
      async ({ signStandaloneApp, notarize, stapleApp }) => {
        signedEngine = await signStandaloneApp(app, {
          identifier: IDENTIFIER,
          enginePin: engine,
          ...(computerUse ? { computerUse } : {}),
          entitlements: ENTITLEMENTS,
          programs: {
            [ENGINE]: {
              identifier: ENGINE_IDENTIFIER,
              entitlements: ENGINE_ENTITLEMENTS,
            },
          },
        });
        signingInput(app, true);
        assert.equal(await inspect(app, true, signedEngine), digest);
        check = 'image';
        const dir = join(temp, 'image');
        mkdirSync(dir);
        execFileSync('/usr/bin/ditto', [app, join(dir, PRODUCT + '.app')]);
        assert.equal(
          await inspect(join(dir, PRODUCT + '.app'), true, signedEngine),
          digest
        );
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
        const mount = join(temp, 'inspect-image');
        mkdirSync(mount, { mode: 0o700 });
        const before = lstatSync(mount);
        try {
          execFileSync(
            '/usr/bin/hdiutil',
            [
              'attach',
              '-readonly',
              '-nobrowse',
              '-noautoopen',
              '-mountpoint',
              mount,
              image,
            ],
            { stdio: 'pipe', timeout: 60000 }
          );
          assert.notEqual(lstatSync(mount).dev, before.dev);
          assert.equal(
            await inspect(join(mount, PRODUCT + '.app'), true, signedEngine),
            digest
          );
        } finally {
          const mounted = lstatSync(mount);
          if (mounted.isDirectory() && mounted.dev !== before.dev) {
            const detach = () =>
              execFileSync('/usr/bin/hdiutil', ['detach', mount], {
                stdio: 'pipe',
                timeout: 60000,
              });
            try {
              detach();
            } catch (error) {
              const current = lstatSync(mount);
              if (current.dev !== mounted.dev || current.ino !== mounted.ino)
                throw error;
              detach();
            }
          }
          const restored = lstatSync(mount);
          assert.equal(restored.dev, before.dev);
          assert.equal(restored.ino, before.ino);
        }
        await notarize(image);
        stapleApp(app);
        signingInput(app, true);
        assert.equal(await inspect(app, true, signedEngine), digest);
      }
    );
    check = 'image';
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip]);
    const unpacked = join(temp, 'inspect-zip');
    mkdirSync(unpacked, { mode: 0o700 });
    const zipHash = hash(readFileSync(zip));
    execFileSync('/usr/bin/ditto', ['-x', '-k', zip, unpacked], {
      stdio: 'pipe',
      timeout: 120000,
    });
    assert.equal(
      await inspect(join(unpacked, PRODUCT + '.app'), true, signedEngine),
      digest
    );
    assert.equal(hash(readFileSync(zip)), zipHash);
    appendFileSync(process.env.GITHUB_OUTPUT, 'sha256=' + zipHash + '\n');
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
