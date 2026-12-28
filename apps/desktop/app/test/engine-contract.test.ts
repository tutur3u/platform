import assert from 'node:assert/strict';
import test from 'node:test';
import {
  admitsNativeService,
  readMetadata,
  compatible,
  nativeContract,
} from '../src/main/engine/contract.ts';

const contract = {
  readFormats: [23],
  writeFormat: 23,
  features: ['chat', 'models', 'settings', 'web-state'],
  protections: ['refuse-missing-database', 'refuse-newer-format'],
};
const meta = {
  features: ['keys'],
  desktopService: 1,
  background: false,
  format: 23,
  contract,
};

test('only the reviewed service and data format can open a native session', () => {
  assert.deepEqual(nativeContract, contract);
  assert.ok(admitsNativeService(meta, false));
  for (const version of ['0.6.5', '0.7.0', '0.7.1', '1.1.0']) {
    assert.ok(admitsNativeService({ ...meta, version }, false));
    assert.ok(
      !admitsNativeService({ ...meta, version, contract: undefined }, false)
    );
  }
  for (const invalid of [
    { desktopService: 2 },
    { desktopService: true },
    { background: true },
    { background: 0 },
    { format: 22 },
    { format: 24 },
    { format: '23' },
  ])
    assert.ok(!admitsNativeService({ ...meta, ...invalid }, false));
});

test('every route and protection is mandatory and no unreviewed set is accepted', () => {
  assert.ok(
    compatible({ ...contract, features: [...contract.features].reverse() })
  );
  for (const key of ['features', 'protections', 'readFormats'] as const) {
    const entries = contract[key];
    for (const entry of entries) {
      const rest = entries.filter((one) => one !== entry);
      for (const given of [
        rest,
        [...rest, rest[0]],
        [...rest, 'unknown'],
        [...entries, entry],
      ]) {
        assert.equal(
          compatible({ ...contract, [key]: given }),
          false,
          String(entry)
        );
      }
    }
  }
  for (const value of [
    null,
    [],
    {},
    { ...contract, extra: true },
    { ...contract, writeFormat: 24 },
    { ...contract, readFormats: [22, 23] },
  ])
    assert.equal(compatible(value), false);
});

test('ambiguous service metadata cannot authorize a session', () => {
  const raw = JSON.stringify(meta);
  assert.deepEqual(readMetadata(raw), meta);
  for (const field of ['"background":false', '"writeFormat":23']) {
    assert.throws(() => readMetadata(raw.replace(field, field + ',' + field)));
  }
  assert.ok(!admitsNativeService(meta, true));
  assert.ok(
    admitsNativeService({ ...meta, features: ['keys', 'offline'] }, true)
  );
});
