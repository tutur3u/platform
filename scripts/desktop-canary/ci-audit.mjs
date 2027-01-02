import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { pin as driverPin } from './driver/bundle.mjs';
import { DEVICE, DEVICE_ID } from './native/device.mjs';
import { buildNumber, engine, storeFormats } from './ci-pin.mjs';
import { assertListed, assertSame, LIST } from './licences.mjs';
import {
  AGE,
  AGE_ENTITLEMENTS,
  AGE_ID,
  assertReceiver,
  verifyReceiverPins,
  enabled,
} from './receiver-material.mjs';
import {
  assertInfo,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  PRODUCT,
  readInfo,
  readPlist,
} from './verify/app-info.mjs';
import { assertContents, assertFiles, ENGINE } from './verify/contents.mjs';
import {
  assertEntitlementsFile,
  assertFuses,
  assertSignatures,
  TEAM,
} from './verify/signature.mjs';

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function assertGate(text) {
  for (const part of [
    "signedAs('com.tuturuuu.desktop.canary')",
    "signedAs('com.tuturuuu.desktop.canary.engine')",
    '113635.100.6.2.6] exists',
    '113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "' + TEAM + '"',
    "await ask('/usr/bin/codesign', check)",
    "await ask('/usr/bin/codesign', inside)",
  ])
    assert.ok(text.includes(part), 'Incomplete Developer ID gate');
  assert.doesNotMatch(
    text,
    /100\.6\.(?:1\.12|2\.1)\]|certificate leaf = H|\.trial/u
  );
}

// Only labels defined here may leave the signing job. Underlying errors can
// include file paths, archive contents or command output.
class InspectionFailure extends Error {}

export function inspectionFailure(error) {
  return error instanceof InspectionFailure ? error.message : null;
}

export function assertSignedEngine(file, info, signedEngine) {
  assert.equal(lstatSync(file).mode & 0o7777, 0o755);
  assert.match(signedEngine, /^[a-f0-9]{64}$/u);
  assert.equal(info.TuturuuuEngineSHA256, signedEngine);
  assert.equal(info.TuturuuuEngineSHA256, hash(readFileSync(file)));
}

export function inspect(app, signed, signedEngine) {
  return inspectBundle(app, signed ? 'signed' : 'unsigned', signedEngine);
}

async function inspectBundle(app, phase, signedEngine) {
  let stage = 'bundle';
  try {
    await auditBundle(app);
    stage = 'files';
    await assertFiles(app, {
      withoutEngine: phase === 'build',
      receiver: enabled,
    });
    stage = 'archive-layout';
    await assertContents(app);
    stage = 'electron-fuses';
    await assertFuses(app);
    stage = 'entitlements';
    assertEntitlementsFile();
    if (enabled) assert.deepEqual(readPlist(AGE_ENTITLEMENTS), {});
    stage = 'app-info';
    const info = readInfo(app);
    assertInfo(info);
    assert.equal(info.CFBundleExecutable, PRODUCT);
    stage = 'build-number';
    assert.equal(info.TuturuuuBuild, buildNumber());
    stage = 'data-formats';
    assert.equal(info.LumenDataFormat, engine.lumenFormat);
    assert.equal(info.TuturuuuStoreFormats, storeFormats);
    stage = 'archive-integrity';
    const bytes = readFileSync(join(app, 'Contents/Resources/app.asar'));
    const size = bytes.readUInt32LE(12);
    const start = 8 + bytes.readUInt32LE(4);
    assert.ok(size > 0 && 16 + size <= start && start < bytes.length);
    const header = bytes.subarray(16, 16 + size);
    assert.equal(
      hash(header),
      info.ElectronAsarIntegrity['Resources/app.asar'].hash
    );
    const root = JSON.parse(header.toString('utf8'));
    const read = (name) => {
      let entry = root;
      for (const part of name.split('/')) entry = entry.files[part];
      assert.match(entry.offset, /^[0-9]+$/u);
      const at = start + Number(entry.offset);
      assert.ok(
        Number.isSafeInteger(entry.size) &&
          entry.size > 0 &&
          at + entry.size <= bytes.length
      );
      const data = bytes.subarray(at, at + entry.size);
      assert.equal(entry.integrity.algorithm, 'SHA256');
      assert.equal(hash(data), entry.integrity.hash);
      return data.toString('utf8');
    };
    stage = 'developer-id-gate';
    assertGate(read('dist/main/this-mac/gate.js'));
    stage = 'owner-receiver';
    verifyReceiverPins(app, info, phase === 'signed');
    assertReceiver(app, phase, read('dist/main/private-update/owner.js'));
    stage = 'configuration';
    const config = read('dist/main/config.js');
    for (const setting of [
      "BUNDLE_ID = 'com.tuturuuu.desktop.canary'",
      "DATA_NAME = 'Tuturuuu Canary'",
      "SWITCHED_DATA_NAME = 'Tuturuuu Canary Test'",
      'UPDATE_FEED_URL = null',
      'BROWSER_SIGN_IN_READY = false',
    ])
      assert.ok(config.includes(setting), 'Canary configuration differs');
    stage = 'computer-use';
    const driver = read('dist/main/labs/computer-use.js');
    const expected = driverPin ? `'${driverPin.cdHash}'` : 'null';
    assert.ok(driver.includes('const HELPER_CDHASH = ' + expected + ';'));
    stage = 'preload';
    assert.match(read('dist/preload/preload.cjs'), /browserOAuth:\s*false/u);
    stage = 'source';
    assert.match(
      process.env.CANARY_SOURCE ?? process.env.GITHUB_SHA,
      /^[0-9a-f]{40}$/u
    );
    const source = read('dist/shared/build.js');
    assert.ok(
      source.includes(process.env.CANARY_SOURCE ?? process.env.GITHUB_SHA) &&
        source.includes(engine.commit)
    );
    stage = 'news';
    const news = read('dist/shared/news/built.js');
    const number = news.match(/"number"\s*:\s*([0-9]+)\s*,/u);
    assert.equal(number?.[1], buildNumber());
    stage = 'licences';
    assertListed(read(LIST));
    if (phase === 'unsigned') {
      stage = 'engine-digest';
      const program = readFileSync(join(app, ENGINE));
      assert.equal(hash(program), engine.sha256);
      stage = 'engine-licences';
      assertSame(program);
    } else if (phase === 'signed') {
      stage = 'signed-engine-digest';
      assertSignedEngine(join(app, ENGINE), info, signedEngine);
      stage = 'signatures';
      assert.match(info.TuturuuuEngineCDHash, /^[a-f0-9]{40}$/u);
      execFileSync(
        '/usr/bin/codesign',
        [
          '--verify',
          '--strict',
          '-R',
          `=cdhash H"${info.TuturuuuEngineCDHash}"`,
          join(app, ENGINE),
        ],
        { stdio: 'pipe' }
      );
      await assertSignatures(app, TEAM, { receiver: enabled });
      for (const [file, id] of [
        [app, IDENTIFIER],
        [join(app, ENGINE), ENGINE_IDENTIFIER],
        ...(enabled
          ? [
              [join(app, AGE), AGE_ID],
              [join(app, DEVICE), DEVICE_ID],
            ]
          : []),
      ]) {
        const rule = [
          'anchor apple generic',
          'identifier "' + id + '"',
          'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
          'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
          'certificate leaf[subject.OU] = "' + TEAM + '"',
        ].join(' and ');
        stage = 'signature-requirement';
        execFileSync(
          '/usr/bin/codesign',
          ['--verify', '--deep', '--strict', '-R', '=' + rule, file],
          { stdio: 'pipe' }
        );
      }
    }
    return hash(bytes);
  } catch {
    throw new InspectionFailure('Canary check failed at ' + stage);
  }
}

// The engine is private and must be absent until the protected signer adds it.
export function inspectBeforeUpload(app) {
  return inspectBundle(app, 'build');
}
