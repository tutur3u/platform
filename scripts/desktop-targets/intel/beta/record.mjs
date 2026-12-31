import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  writeEngineRecord,
  verifyEngineRecord,
} from '../../beta/engine-record.mjs';
import { pin } from './approval.mjs';

export function record(app, installed) {
  const binary = join(
    process.env.GITHUB_WORKSPACE,
    'apps/lumen/app/dist/service/lumen-darwin-x64'
  );
  const receipt = JSON.parse(readFileSync(binary + '.json', 'utf8'));
  assert.equal(receipt.sha256, pin.engineHash);
  assert.equal(receipt.size, pin.engineSize);
  const options = {
    app,
    target: 'darwin-x64',
    receipt,
    version: '0.7.3',
    expectedCommit: process.env.EXPECTED_SHA,
    program: installed
      ? join(installed, 'Contents/Resources/lumen/lumen')
      : binary,
  };
  if (installed)
    verifyEngineRecord({
      ...options,
      asar: join(installed, 'Contents/Resources/app.asar'),
    });
  else writeEngineRecord(options);
}
