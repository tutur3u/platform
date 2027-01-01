import assert from 'node:assert/strict';
import test from 'node:test';
import { isNewer, readRelease } from '../src/main/update-notice.ts';

test('installed copies take every later Nightly, and never the long form', () => {
  const reads = (version: string) =>
    readRelease(
      JSON.stringify({
        currentRelease: version,
        releases: [{ version, updateTo: { pub_date: '2027-01-01T00:00:00Z' } }],
      })
    );
  const newest = '1.1.26123103';
  // The scripts of the Nightly have a test that they name builds like these.
  const versions = [
    newest,
    '1.1.27010101',
    '1.1.27010102',
    '1.1.27123199',
    '1.1.28010101',
  ];
  for (const [index, version] of versions.entries()) {
    assert.match(version, /^\d+\.\d+\.\d+$/u);
    assert.equal(reads(version)?.version, version);
    for (const older of versions.slice(0, index)) {
      assert.ok(isNewer(version, older));
      assert.ok(!isNewer(older, version));
    }
  }
  for (const wrong of ['1.1.1.270101.0001', '1.1.1'])
    assert.ok(!isNewer(wrong, newest), wrong);
  assert.equal(reads('1.1.1.270101.0001'), null);
});
