import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest, helper, parent, verify } from './release.mjs';

// Reviewed together with HELPER_CDHASH in the packaged main process. Never
// derive either trust anchor from the incoming app or a runner setting.
export const pin = null;
export const root = 'Contents/Helpers/Tuturuuu Computer Use.app';
const teamId = '8H6TTBD6T8';
export const paths = [
  'Frameworks/libLiteRtDispatch_AppleCoreAI.dylib',
  'Frameworks/liblitert-lm.dylib',
  'Helpers/act',
  'Helpers/model',
  'Info.plist',
  'MacOS/Tuturuuu Computer Use',
  'Resources/keymap.json',
  'Resources/licences/APACHE-2.0.txt',
  'Resources/licences/EXTERNAL-WORK.txt',
  'Resources/licences/SKYFALL-MIT.txt',
  '_CodeSignature/CodeResources',
]
  .map((name) => 'Contents/' + name)
  .sort();

export function identity(result) {
  assert.equal(result.status, 0, 'Unreadable helper signature');
  const lines = result.stderr.split('\n');
  for (const expected of ['Identifier=' + helper, 'TeamIdentifier=' + teamId])
    assert.ok(lines.includes(expected), 'Wrong helper identity');
  assert.match(result.stderr, /^Authority=Developer ID Application: /mu);
  assert.match(result.stderr, /^Timestamp=.+$/mu);
  const hashes = lines.filter((line) => line.startsWith('CDHash='));
  assert.equal(hashes.length, 1);
  const hash = hashes[0].slice(7);
  assert.match(hash, /^[0-9a-f]{40}$/u);
  return hash;
}

export function inventory(folder) {
  const files = {};
  function walk(path, prefix) {
    assert.ok(lstatSync(path).isDirectory());
    for (const name of readdirSync(path).sort()) {
      const key = prefix + name;
      const full = join(path, name);
      const info = lstatSync(full);
      if (info.isDirectory()) {
        assert.ok(paths.some((file) => file.startsWith(key + '/')));
        walk(full, key + '/');
      } else {
        assert.ok(paths.includes(key) && info.isFile() && info.nlink === 1);
        files[key] = digest(readFileSync(full));
      }
    }
  }
  walk(folder, '');
  assert.deepEqual(Object.keys(files).sort(), paths);
  return files;
}

function describe(folder) {
  const files = inventory(folder);
  verify(folder, helper);
  const cdHash = identity(
    spawnSync('/usr/bin/codesign', ['-d', '--verbose=4', folder], {
      encoding: 'utf8',
    })
  );
  const manifest = Buffer.from(
    JSON.stringify({
      version: 1,
      identifier: helper,
      teamId,
      cdHash,
      files,
    })
  );
  return { cdHash, manifest, sha256: digest(manifest) };
}

function checked(folder) {
  assert.ok(pin, 'Computer use is disabled');
  const { cdHash, manifest, sha256 } = describe(folder);
  assert.equal(sha256, pin.sha256);
  assert.equal(cdHash, pin.cdHash);
  return { manifest, sha256 };
}

export function embed(app, source) {
  if (!pin) return;
  checked(source);
  const destination = join(app, root);
  assert.ok(lstatSync(join(app, 'Contents')).isDirectory());
  mkdirSync(dirname(destination), { mode: 0o755 });
  cpSync(source, destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  checked(destination);
}

export function signingInput(app, signed = false) {
  if (!pin) return undefined;
  assert.ok(lstatSync(join(app, 'Contents/Helpers')).isDirectory());
  const input = checked(join(app, root));
  if (signed) verify(app, parent);
  return input;
}

// Emit candidate digests for independent review. This never updates the pin.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  assert.equal(process.argv.length, 3);
  const { manifest, sha256 } = describe(process.argv[2]);
  console.log(manifest.toString('utf8'));
  console.log(sha256);
}
