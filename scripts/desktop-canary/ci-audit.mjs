import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { buildNumber, engine } from './ci-pin.mjs';
import {
  assertInfo,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  PRODUCT,
  readInfo,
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

export async function inspect(app, signed) {
  await auditBundle(app);
  await assertFiles(app);
  await assertContents(app);
  await assertFuses(app);
  assertEntitlementsFile();
  const info = readInfo(app);
  assertInfo(info);
  assert.equal(info.CFBundleExecutable, PRODUCT);
  assert.equal(info.TuturuuuBuild, buildNumber());
  assert.equal(info.LumenDataFormat, engine.lumenFormat);
  assert.equal(info.TuturuuuStoreFormats, '1 2 3 4 5 6 7 8 9');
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
  assertGate(read('dist/main/this-mac/gate.js'));
  const config = read('dist/main/config.js');
  for (const setting of [
    "BUNDLE_ID = 'com.tuturuuu.desktop.canary'",
    "DATA_NAME = 'Tuturuuu Canary'",
    "SWITCHED_DATA_NAME = 'Tuturuuu Canary Test'",
    'UPDATE_FEED_URL = null',
    'BROWSER_SIGN_IN_READY = false',
  ])
    assert.ok(config.includes(setting), 'Canary configuration differs');
  assert.match(read('dist/preload/preload.cjs'), /browserOAuth:\s*false/u);
  assert.match(process.env.GITHUB_SHA, /^[0-9a-f]{40}$/u);
  const source = read('dist/shared/build.js');
  assert.ok(
    source.includes(process.env.GITHUB_SHA) && source.includes(engine.name)
  );
  const news = read('dist/shared/news/built.js');
  const number = news.match(/"number"\s*:\s*([0-9]+)\s*,/u);
  assert.equal(number?.[1], buildNumber());
  if (!signed) {
    assert.equal(hash(readFileSync(join(app, ENGINE))), engine.sha256);
  } else {
    await assertSignatures(app, TEAM);
    for (const [file, id] of [
      [app, IDENTIFIER],
      [join(app, ENGINE), ENGINE_IDENTIFIER],
    ]) {
      const rule = [
        'anchor apple generic',
        'identifier "' + id + '"',
        'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
        'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
        'certificate leaf[subject.OU] = "' + TEAM + '"',
      ].join(' and ');
      execFileSync('/usr/bin/codesign', [
        '--verify',
        '--deep',
        '--strict',
        '-R',
        '=' + rule,
        file,
      ]);
    }
  }
  return hash(bytes);
}
