import { expect, test } from 'bun:test';
import { MIGRATIONS } from '../src/db/database';
import { contract, requireContract } from '../src/service-contract';

test('native capabilities and storage must agree before build and startup', () => {
  expect(() => requireContract(contract, MIGRATIONS.length)).not.toThrow();
  expect(() => requireContract(contract, 24)).toThrow('Unsupported service contract');
  for (const invalid of [
    null, { ...contract, readFormats: [22, 23] }, { ...contract, writeFormat: 24 },
    { ...contract, features: ['chat', 'chat', 'settings', 'web-state'] },
    { ...contract, protections: ['refuse-newer-format'] }, { ...contract, extra: true },
  ]) expect(() => requireContract(invalid, MIGRATIONS.length)).toThrow('Unsupported service contract');
});
