// The sums and sizes that an approval to publish names, from the files that the
// check of the update has opened and read. They are no secret, and the log is
// public. This allows nothing and publishes nothing.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { PRODUCT } from '../desktop-nightly/app-info.mjs';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import {
  CHECKSUMS,
  describeFile,
  DISK_IMAGE,
  UPDATE,
} from '../desktop-nightly/release-files.mjs';

/** `inspected` holds the app from the disk image and the one from the zip. */
export async function sumsOf(release, inspected) {
  const engineIn = (folder) =>
    describeFile(join(inspected, folder, `${PRODUCT}.app`, ENGINE));
  const engine = await engineIn('image');
  assert.deepEqual(engine, await engineIn('zip'), 'The engines differ');
  const sums = {
    zip: await describeFile(join(release, UPDATE)),
    dmg: await describeFile(join(release, DISK_IMAGE)),
    checksums: await describeFile(join(release, CHECKSUMS)),
    signed_engine: engine,
  };
  return Object.entries(sums).map(
    ([name, { sha256, size }]) => `${name}_sha256 ${sha256} (${size} bytes)`
  );
}
