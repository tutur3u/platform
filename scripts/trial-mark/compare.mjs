// Usage: compare.mjs OLDER NEWER
// Shows what two public apps have in common where they update themselves: the
// code that downloads an update and takes the download mark off it, the
// installer of macOS in the app, and the entry that makes macOS mark files.
// Each part is named with its checksum. Anything that differs and is not one of
// the differences below fails.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appOf, known, nameOf } from './public.mjs';

const [older, newer, ...more] = process.argv.slice(2);
assert.ok(newer && !more.length, 'Two versions are required');
console.log(`APP ${nameOf(known(older))}`);
console.log(`APP ${nameOf(known(newer))}`);

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const MAIN = 'dist/main/';
/** Every script of the app that has to do with its updates. */
const isPart = (path) =>
  path.startsWith(`${MAIN}updates/`) ||
  [
    'main.js',
    'config.js',
    'updater.js',
    'unpacked-update.js',
    'update-activity.js',
    'update-notice.js',
    'no-private-update.js',
  ].some((name) => path === MAIN + name);
/** Without these, an update could not be fetched, unmarked or installed. */
const NEEDED = ['updater.js', 'unpacked-update.js', 'updates/public.js'];

/** The files of an archive as Electron packs it: a header, then the contents. */
function filesIn(archive) {
  const data = readFileSync(archive);
  const start = 8 + data.readUInt32LE(4);
  const header = JSON.parse(
    data.toString('utf8', 16, 16 + data.readUInt32LE(12))
  );
  const files = new Map();
  const walk = (folder, path) => {
    for (const [name, entry] of Object.entries(folder.files)) {
      if (entry.files) walk(entry, `${path}${name}/`);
      else if (entry.offset !== undefined) {
        const from = start + Number(entry.offset);
        files.set(path + name, data.subarray(from, from + entry.size));
      }
    }
  };
  walk(header, '');
  return files;
}

/**
 * Version 1.1.1 offers to move to Applications when macOS runs it from a
 * read-only copy. These lines of `start.js` ask for that, after the updater has
 * begun. The other files do that work, and the switch to another channel.
 */
const ADDED = [
  "import { offerPlace } from './place.js';",
  "    void offerPlace(() => host.window()?.window).catch(() => console.warn('[place] Nobody could be asked'));",
];
const OTHER_WORK = ['again.js', 'channels.js', 'place.js'].map(
  (name) => `${MAIN}updates/${name}`
);

function compareScripts() {
  const [one, two] = [older, newer].map((version) =>
    filesIn(join(appOf(version), 'Contents/Resources/app.asar'))
  );
  for (const name of NEEDED) assert.ok(one.has(MAIN + name), `No ${name}`);
  const paths = [...new Set([...one.keys(), ...two.keys()])].filter(isPart);
  const others = [];
  for (const path of paths.sort()) {
    const [before, after] = [one.get(path), two.get(path)];
    if (before && after?.equals(before)) {
      console.log(`EQUAL ${sha256(before)} ${path}`);
      continue;
    }
    others.push(path);
    const sums = [before, after].map((data) => (data ? sha256(data) : 'none'));
    console.log(`DIFFERS ${sums.join(' ')} ${path}`);
    if (path !== `${MAIN}updates/start.js`) continue;
    const lines = after.toString('utf8').split('\n');
    const rest = lines.filter((line) => !ADDED.includes(line));
    assert.equal(lines.length - rest.length, ADDED.length, 'Other lines');
    assert.equal(rest.join('\n'), before.toString('utf8'), 'Other lines');
    for (const line of ADDED) console.log(`ONLY ADDED ${line.trim()}`);
  }
  for (const path of others)
    assert.ok(
      [`${MAIN}updates/start.js`, ...OTHER_WORK].includes(path),
      `${path} differs`
    );
  // What the update itself needs asks none of the files that differ.
  for (const name of NEEDED) {
    const text = two.get(MAIN + name).toString('utf8');
    for (const path of others)
      assert.ok(!text.includes(path.split('/').at(-1)), `${name} uses ${path}`);
  }
}

/** Each release is signed anew, so the signature is taken off a copy. */
function compareInstaller() {
  const folder = mkdtempSync(join(tmpdir(), 'compare-'));
  const at = 'Contents/Frameworks';
  for (const path of [
    `${at}/Squirrel.framework/Versions/A/Squirrel`,
    `${at}/Squirrel.framework/Versions/A/Resources/ShipIt`,
    `${at}/Electron Framework.framework/Versions/A/Electron Framework`,
  ]) {
    const sums = [older, newer].map((version) => {
      const copy = join(folder, `${version}-${path.split('/').at(-1)}`);
      copyFileSync(join(appOf(version), path), copy);
      execFileSync('codesign', ['--remove-signature', copy]);
      return sha256(readFileSync(copy));
    });
    assert.equal(sums[0], sums[1], `${path} differs`);
    console.log(`EQUAL ${sums[0]} ${path}, without its signature`);
  }
}

/** What names a release itself, and has to differ. */
const OWN = [
  'CFBundleShortVersionString',
  'CFBundleVersion',
  'ElectronAsarIntegrity',
  'NSHumanReadableCopyright',
  'TuturuuuAppTree',
  'TuturuuuBuild',
];
function compareInfo() {
  const [one, two] = [older, newer].map((version) =>
    JSON.parse(
      execFileSync(
        'plutil',
        [
          '-convert',
          'json',
          '-o',
          '-',
          join(appOf(version), 'Contents/Info.plist'),
        ],
        { encoding: 'utf8' }
      )
    )
  );
  const keys = [...new Set([...Object.keys(one), ...Object.keys(two)])].sort();
  for (const key of keys) {
    const [before, after] = [one, two].map((info) => JSON.stringify(info[key]));
    if (before === after) continue;
    console.log(`DIFFERS Info.plist ${key}`);
    assert.ok(OWN.includes(key), `${key} differs`);
  }
  for (const info of [one, two])
    assert.equal(info.LSFileQuarantineEnabled, true, 'macOS marks nothing');
  console.log('EQUAL Info.plist LSFileQuarantineEnabled = true');
}

compareScripts();
compareInstaller();
compareInfo();
console.log(`PASS ${newer} updates itself with the same parts as ${older}`);
