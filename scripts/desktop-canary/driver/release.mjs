// Prepare an isolated Developer ID source tree. Never edit the development
// helper, run its scripts, or include private source in the Electron archive.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const manifestHash =
  'bb26adf07fe5708b44aced05d6ce30f11f0c28493cc0a926ebe322b437b87cbc';
export const parent = 'com.tuturuuu.desktop.canary';
export const helper = parent + '.computer-use';
export const digest = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');

export function requirement(id) {
  assert.ok([parent, helper].includes(id));
  return [
    'anchor apple generic',
    `identifier "${id}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
  ].join(' and ');
}

export function verify(path, id, run = execFileSync) {
  run(
    '/usr/bin/codesign',
    ['--verify', '--deep', '--strict', '-R', '=' + requirement(id), path],
    { stdio: 'pipe' }
  );
}

function once(text, pattern, replacement) {
  const matches = [...text.matchAll(pattern)];
  assert.equal(matches.length, 1, 'Unexpected helper source');
  return text.replace(pattern, () => replacement);
}

// Keep the exact leaf pin as well as the Developer ID and bundle requirements.
function swiftRule(id) {
  return (
    JSON.stringify(requirement(id)).slice(0, -1) +
    String.raw` and certificate leaf = H\"\(Signer.certificate)\""`
  );
}

export function releaseSource(name, bytes) {
  const text = () => bytes.toString('utf8');
  switch (name) {
    case 'Sources/Shared/Unlocked.swift':
      return once(
        text(),
        /^        let rule = .*$/gm,
        '        let rule = ' + swiftRule(parent)
      );
    case 'Sources/Act/Parent.swift':
      return once(
        text(),
        /^    \/\/\/ Apple's chain,[^\n]*\n    static let rule = [^\n]*\n        \+ [^\n]*\n        \+ [^\n]*$/gm,
        '    static let rule = ' + swiftRule(helper)
      );
    case 'packaging/sign-helper.sh':
    case 'packaging/sign-libraries.sh':
      return once(text(), /--timestamp=none/g, '--timestamp');
    case 'packaging/check-helper.sh':
      return once(
        text(),
        /  grep -q '\^Authority=Apple Development: .*$/gm,
        `  grep -q '^Authority=Developer ID Application: ' <<< "$d" || bad "certificate of $1"
  grep -q '^Timestamp=' <<< "$d" || bad "timestamp of $1"
  codesign --verify --strict -R '=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$1" || bad "Developer ID of $1"`
      );
    default:
      return bytes;
  }
}

/** The bytes of a file that is no link. What is checked is what is read. */
export function readPlain(path, { oneName = false } = {}) {
  const file = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const info = fstatSync(file);
    assert.ok(info.isFile(), 'Expected a file');
    assert.ok(!oneName || info.nlink === 1, 'Expected a file with one name');
    return readFileSync(file);
  } finally {
    closeSync(file);
  }
}

export function prepareRelease(source, manifest, destination) {
  const list = readFileSync(manifest);
  assert.equal(digest(list), manifestHash, 'Unreviewed helper manifest');
  const files = list
    .toString('utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => {
      const [hash, name] = line.split('\t');
      assert.ok(
        name && !name.split('/').some((part) => !part || part === '..')
      );
      const path = join(source, name);
      const bytes = readPlain(path);
      assert.equal(digest(bytes), hash, name);
      return [name, releaseSource(name, bytes)];
    });
  mkdirSync(destination, { mode: 0o700 });
  for (const [name, bytes] of files) {
    const path = join(destination, name);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, {
      flag: 'wx',
      mode: name.endsWith('.sh') ? 0o700 : 0o600,
    });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  assert.equal(process.argv.length, 5);
  prepareRelease(...process.argv.slice(2));
}
