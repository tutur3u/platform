import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readFileSnapshot } from '../safe-fs.js';

const parent = 'com.tuturuuu.desktop.canary';
const identifier = parent + '.computer-use';
const team = '8H6TTBD6T8';
const bundle = 'Tuturuuu Computer Use.app';
const programs = new Map([
  ['Contents/Helpers/act', '.act'],
  ['Contents/Helpers/model', '.model'],
  [
    'Contents/Frameworks/libLiteRtDispatch_AppleCoreAI.dylib',
    '.litert-dispatch',
  ],
  ['Contents/Frameworks/liblitert-lm.dylib', '.litert-lm'],
]);
const files = [
  ...programs.keys(),
  'Contents/MacOS/Tuturuuu Computer Use',
  'Contents/Info.plist',
  'Contents/Resources/keymap.json',
  'Contents/Resources/licences/APACHE-2.0.txt',
  'Contents/Resources/licences/EXTERNAL-WORK.txt',
  'Contents/Resources/licences/SKYFALL-MIT.txt',
  'Contents/_CodeSignature/CodeResources',
];

function requireValid(condition) {
  if (!condition) throw new Error('Invalid Computer Use signature input');
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function exactKeys(value, keys) {
  requireValid(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key))
  );
}

// Only the trusted signing driver supplies the pin. Never discover a manifest
// or its expected digest in the input app or its environment.
function parseManifest(input) {
  exactKeys(input, ['manifest', 'sha256']);
  const { manifest, sha256 } = input;
  requireValid(
    Buffer.isBuffer(manifest) &&
      manifest.length <= 16384 &&
      hash(manifest) === sha256
  );
  const text = new TextDecoder('utf-8', { fatal: true }).decode(manifest);
  const data = JSON.parse(text);
  exactKeys(data, ['version', 'identifier', 'teamId', 'cdHash', 'files']);
  exactKeys(data.files, files);
  // The schema contains only fixed names, hex strings and the version number.
  // A round trip rejects duplicate keys, including escaped aliases.
  requireValid(
    text.replace(/"[^"]*"|\s+/gu, (s) => (s.startsWith('"') ? s : '')) ===
      JSON.stringify(data) &&
      data.version === 1 &&
      data.identifier === identifier &&
      data.teamId === team &&
      typeof data.cdHash === 'string' &&
      /^[a-f0-9]{40}$/u.test(data.cdHash) &&
      files.every(
        (key) =>
          typeof data.files[key] === 'string' &&
          /^[a-f0-9]{64}$/u.test(data.files[key])
      )
  );
  return data;
}

async function verifyTree(root, digests) {
  async function visit(directory, prefix) {
    requireValid((await lstat(directory)).isDirectory());
    const children = new Set(
      files
        .filter((file) => file.startsWith(prefix))
        .map((file) => file.slice(prefix.length).split('/')[0])
    );
    const names = await readdir(directory);
    requireValid(names.length === children.size);
    for (const name of names) {
      requireValid(children.has(name));
      const key = prefix + name;
      const path = join(directory, name);
      if (!Object.hasOwn(digests, key)) {
        await visit(path, key + '/');
        continue;
      }
      requireValid((await lstat(path)).isFile());
      const { data, stat } = await readFileSnapshot(path, {
        maxBytes: 512 * 1024 * 1024,
      });
      requireValid(stat.nlink === 1 && hash(data) === digests[key]);
    }
  }
  await visit(root, '');
}

function verifyCode(inspect, path, id, identity, cdHash) {
  function run(args) {
    const result = inspect('/usr/bin/codesign', [...args, path], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 65536,
    });
    requireValid(result.status === 0 && !result.error);
    return result.stderr;
  }
  const requirement = [
    'anchor apple generic',
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    `certificate leaf[subject.OU] = "${team}"`,
    `identifier "${id}"`,
  ].join(' and ');
  // Each nested program has a distinct identifier. Apply its requirement
  // separately from the recursive bundle check.
  const verify = ['--verify', '--strict', '--all-architectures'];
  if (cdHash) run([...verify, '--deep']);
  run([...verify, '-R=' + requirement]);
  const lines = run(['-d', '--verbose=4']).split('\n');
  function field(name, expected) {
    const matches = lines.filter((line) => line.startsWith(name + '='));
    requireValid(matches.length === 1 && matches[0] === name + '=' + expected);
  }
  field('Identifier', id);
  field('TeamIdentifier', team);
  if (cdHash) field('CDHash', cdHash);
  requireValid(
    lines.find((line) => line.startsWith('Authority=')) ===
      'Authority=' + identity
  );
}

export async function computerUseGuard(app, input, outerId, identity, inspect) {
  const contents = join(app, 'Contents');
  const helpers = join(contents, 'Helpers');
  const root = join(helpers, bundle);
  const manifest = input === undefined ? undefined : parseManifest(input);
  const verify = async (signed = true) => {
    if (!manifest) {
      try {
        await lstat(root);
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
        throw error;
      }
      throw new Error('Unpinned Computer Use helper');
    }
    // Check the literal directory entries even on case-insensitive volumes.
    requireValid((await lstat(app)).isDirectory());
    requireValid((await lstat(contents)).isDirectory());
    requireValid((await readdir(contents)).includes('Helpers'));
    requireValid((await lstat(helpers)).isDirectory());
    const entries = await readdir(helpers);
    requireValid(
      outerId === parent &&
        process.env.APPLE_TEAM_ID === team &&
        entries.length === 1 &&
        entries[0] === bundle
    );
    if (signed) verifyCode(inspect, app, parent, identity);
    await verifyTree(root, manifest.files);
    verifyCode(inspect, root, identifier, identity, manifest.cdHash);
    for (const [file, suffix] of programs)
      verifyCode(inspect, join(root, file), identifier + suffix, identity);
  };
  await verify(false);
  return { root: manifest ? root : undefined, verify };
}
