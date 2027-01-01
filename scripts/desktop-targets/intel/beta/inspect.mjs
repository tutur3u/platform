import { assertSharedAccess } from './access.mjs';
import { requireIdentity } from '../../beta/identity.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditBundle } from '../../../desktop-deployment/audit-bundle.mjs';
import { buildFor } from '../../../desktop-stable/contract.mjs';
import { assertProvenance } from '../../../desktop-stable/source-pin.mjs';
import { assertStamped } from '../../../desktop-stable/news.mjs';
import {
  assertInfo,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  readInfo,
} from '../../../desktop-nightly/app-info.mjs';
import { assertContents } from '../../../desktop-nightly/contents.mjs';
import {
  assertEntitlementsFile,
  assertFuses,
  assertRequirement,
} from '../../../desktop-nightly/signature.mjs';
import { inspectNative } from '../pair.mjs';
import { pin, source, version } from './approval.mjs';
import { assertFiles, DATABASE_MODULE, ENGINE } from './contents.mjs';
import { verifyArchive, verifyEngine } from './licences.mjs';
import { assertSignatures, TEAM } from './signatures.mjs';

export async function inspect(app, signed, expected = pin.engineHash) {
  await auditBundle(app);
  assertSharedAccess(app);
  await assertFiles(app);
  await assertContents(app, DATABASE_MODULE);
  const info = readInfo(app);
  assertInfo(info, version);
  assert.equal(info.TuturuuuBuild, buildFor(version));
  assert.equal(info.LumenDataFormat, '23');
  assert.match(info.TuturuuuStoreFormats ?? '', /^1(?: [1-9]\d{0,8})*$/u);
  assertProvenance(info, source);
  assertEntitlementsFile();
  await assertFuses(app);
  inspectNative(join(app, 'Contents'), 'Tuturuuu', (file) => {
    assert(lstatSync(file).isFile());
    return execFileSync('/usr/bin/lipo', ['-archs', file], {
      encoding: 'utf8',
    }).trim();
  });
  const program = join(app, ENGINE);
  const engine = verifyEngine(program, expected);
  if (!signed) {
    requireIdentity('darwin-x64', '0.7.3', engine, pin.engineHash);
    assert.equal(lstatSync(program).size, pin.engineSize);
  }
  const bytes = readFileSync(join(app, 'Contents/Resources/app.asar'));
  verifyArchive(bytes);
  const start = bytes.indexOf('export const BUILT = ');
  assert(start >= 0);
  assertStamped(bytes.toString('utf8', start, start + 400), version);
  for (const value of [
    source,
    '0.7.3',
    pin.engineHash,
    'tuturuuu.com/download',
    'macOS Keychain',
    'Chuỗi khóa macOS',
    '113635.100.6.1.13] exists',
    '113635.100.6.2.6] exists',
  ])
    assert(bytes.includes(value), 'Incomplete Intel app');
  for (const value of [
    'native/releases.json',
    'latest/releases.json',
    'desktop.nightly',
    'desktop.canary',
    '113635.100.6.1.12',
    '113635.100.6.2.1]',
    'preview-document',
    'sign-in-preview',
    'previewMenu',
  ])
    assert(!bytes.includes(value), 'Unexpected channel or preview');
  if (!signed) return engine;
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', app]);
  await assertSignatures(app, TEAM);
  for (const [file, identifier] of [
    [app, IDENTIFIER],
    [program, ENGINE_IDENTIFIER],
  ]) {
    const result = spawnSync('/usr/bin/codesign', ['-d', '-r-', file], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0);
    assertRequirement(result.stdout, TEAM, identifier);
  }
  return engine;
}
