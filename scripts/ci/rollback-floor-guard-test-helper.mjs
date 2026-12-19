// Shared fixtures for the GH-446 rollback floor guard tests
// (rollback-floor-guard.test.mjs and rollback-floor-guard-wiring.test.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ROLLBACK_SIGNER_SECRET,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIVE = 'b'.repeat(40);
export const VERSION = '11111111-1111-4111-8111-111111111111';
export const SIGNED = {
  resources: {
    bindings: [{ type: 'secret_text', name: ROLLBACK_SIGNER_SECRET }],
  },
};
export const UNSIGNED = {
  resources: { bindings: [{ type: 'secret_text', name: 'OTHER_SECRET' }] },
};
export const refused = (pattern) => (error) => {
  assert.ok(error instanceof RollbackRefusedError, error?.stack);
  assert.match(error.message, pattern);
  assert.match(error.message, /Nothing was rolled back/);
  return true;
};
export const allow = async () => {};
export const refuse = async () => {
  throw new RollbackRefusedError('fixture refusal');
};
export const lets = async (promise) =>
  promise.then(
    () => true,
    () => false
  );

// Mutants: each copy imports its siblings from this directory, so only the
// mutated line differs from the real module.
const mutantDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'rollback-guard-mutants-')
);
test.after(() => fs.rmSync(mutantDir, { recursive: true, force: true }));
let mutantCount = 0;
export async function mutant(file, from, to) {
  const source = fs.readFileSync(path.join(HERE, file), 'utf8');
  assert.equal(
    source.split(from).length,
    2,
    `mutation site must be unique in ${file}: ${from}`
  );
  const mutated = source
    .replace(from, to)
    .replace(
      /from '\.\/([^']+)'/gu,
      (_match, sibling) =>
        `from '${pathToFileURL(path.join(HERE, sibling)).href}'`
    );
  const file2 = path.join(mutantDir, `m${(mutantCount += 1)}-${file}`);
  fs.writeFileSync(file2, mutated);
  return import(pathToFileURL(file2).href);
}
