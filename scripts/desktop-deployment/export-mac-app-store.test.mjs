import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  exportArguments,
  exportOptions,
  redact,
} from './export-mac-app-store.mjs';

test('the export is a Mac App Store export that keeps the ledger version', () => {
  assert.deepEqual(exportOptions('ABCDE12345'), {
    method: 'app-store-connect',
    destination: 'export',
    signingStyle: 'automatic',
    teamID: 'ABCDE12345',
    manageAppVersionAndBuildNumber: false,
    uploadSymbols: true,
  });
});

test('only the export step holds Apple account access', () => {
  const args = exportArguments({
    archive: 'a',
    exportPath: 'b',
    optionsPath: 'c',
    key: { path: 'key.p8', id: 'KEYID', issuer: 'ISSUER' },
  });
  assert.equal(args[0], '-exportArchive');
  assert.ok(args.includes('-allowProvisioningUpdates'));
  const script = readFileSync(
    new URL('./mac-app-store-cloud-build.sh', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(
    script,
    /-allowProvisioningUpdates|-authenticationKey|APP_STORE_CONNECT/u
  );
  assert.match(script, /CODE_SIGN_STYLE=Manual/u);
  assert.match(script, /CODE_SIGN_IDENTITY=-/u);
  assert.match(script, /CODE_SIGNING_REQUIRED=NO/u);
  assert.match(script, /CODE_SIGNING_ALLOWED=NO/u);
  assert.match(script, /RUNTIME_EXCEPTION_ALLOW_JIT=NO/u);
  const before = script.indexOf('signing-guard.mjs before');
  const exported = script.indexOf('export-mac-app-store.mjs');
  const after = script.indexOf('signing-guard.mjs after');
  assert.ok(before > 0 && before < exported && exported < after);
});

test('key identifiers are removed from Xcode output', () => {
  assert.equal(
    redact('-authenticationKeyID KEYID -i ISSUER KEYID', [
      'KEYID',
      'ISSUER',
      '',
    ]),
    '-authenticationKeyID [redacted] -i [redacted] [redacted]'
  );
});
