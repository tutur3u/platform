import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = readFileSync(
  new URL('./desktop-service.ts.txt', import.meta.url),
  'utf8'
);
const { isDesktopService } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(stripTypeScriptTypes(source)).toString('base64')
);
const contract = {
  writeFormat: 23,
  readFormats: [23],
  features: ['chat', 'models', 'settings', 'web-state'],
  protections: ['refuse-missing-database', 'refuse-newer-format'],
};
const valid = {
  desktopService: 1,
  background: false,
  format: 23,
  features: ['keys'],
  contract,
};
test('The desktop service must speak the complete pinned contract', () => {
  assert.equal(isDesktopService(valid), true);
  assert.equal(isDesktopService({ ...valid, version: '0.7.3' }), true);
  for (const patch of [
    { desktopService: 2 },
    { background: true },
    { format: 22 },
    { format: 24 },
    { features: [] },
    { features: ['extra'] },
    { features: ['keys', 'other'] },
    { version: '0.7.0' },
    { contract: null },
  ]) {
    assert.equal(isDesktopService({ ...valid, ...patch }), false);
  }
  for (const patch of [
    { writeFormat: 22 },
    { readFormats: [24] },
    { readFormats: [23, 24] },
    { features: ['chat', 'models', 'settings', 'settings'] },
    { protections: [] },
    { extra: 1 },
  ]) {
    assert.equal(
      isDesktopService({ ...valid, contract: { ...contract, ...patch } }),
      false
    );
  }
  for (const key of ['features', 'protections']) {
    for (const value of contract[key]) {
      const changed = {
        ...contract,
        [key]: contract[key].filter((item) => item !== value),
      };
      assert.equal(isDesktopService({ ...valid, contract: changed }), false);
    }
  }
});
