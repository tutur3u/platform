// Offline intake only. These pins grant no permission to package or run Cua.
import assert from 'node:assert/strict';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest } from './release.mjs';

const archive = 'cua-driver-rs-0.87.0-darwin-universal-binary.tar.gz';
const inputs = [
  [
    archive,
    38588745,
    'e76bb4bda0a75246a23b89bf8145975d622545f9a0c79b6e00ef2eba7d34a24d',
  ],
  [
    archive + '.sigstore.json',
    8741,
    '17a9c33ecd58c070d2ed1f6df5ee7093336473455c54cf91012646cf32bccfa7',
  ],
  [
    'cua-driver',
    50307360,
    '05a72258b0dd58bcc2fca04f02f3e2506b3b87443b86494f0a6e256e3860b9f9',
  ],
];

export function verifyCua(directory) {
  for (const [name, size, sha256] of inputs) {
    const file = openSync(
      join(directory, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const info = fstatSync(file);
      assert.ok(info.isFile() && info.nlink === 1, 'Expected a private file');
      assert.equal(info.size, size, 'Unexpected size for ' + name);
      assert.equal(
        digest(readFileSync(file)),
        sha256,
        'Wrong SHA-256 for ' + name
      );
    } finally {
      closeSync(file);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  assert.equal(process.argv.length, 3);
  verifyCua(process.argv[2]);
  console.log('Cua Driver 0.87.0 intake hashes match');
}
