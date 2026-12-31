import assert from 'node:assert/strict';
import test from 'node:test';
import { isNewer, readRelease } from '../src/main/update-notice.ts';

const contract = '../../../../scripts/desktop-nightly-release/contract.mjs';
const { versionOf } = (await import(contract)) as {
  versionOf(release: { build: string }): string;
};

test('installed copies take every later Nightly, and never the long form', () => {
  const reads = (version: string) =>
    readRelease(
      JSON.stringify({
        currentRelease: version,
        releases: [{ version, updateTo: { pub_date: '2027-01-01T00:00:00Z' } }],
      })
    );
  // The highest one that people may have when this rule was written.
  const newest = '1.1.26123103';
  const versions = [newest].concat(
    ['27010101', '27010102', '27123199', '28010101'].map((number) =>
      versionOf({ build: number })
    )
  );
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
