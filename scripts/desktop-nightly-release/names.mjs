// The name that macOS gets for every program inside Tuturuuu (Nightly). The signer
// takes it from the files, which the build job made, and macOS ties saved keys
// to it. So no program may carry the name of another app, or a name nobody knows.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstat, mkdtemp, open, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DATABASE_MODULE, ENGINE } from '../desktop-canary/verify/contents.mjs';
import { ENGINE_IDENTIFIER, IDENTIFIER, PRODUCT } from './contract.mjs';

const FRAMEWORKS = 'Contents/Frameworks';
const ELECTRON = `${FRAMEWORKS}/Electron Framework.framework`;

/** A bundle and its main program share one name. */
const framework = (name, identifier) => [
  [`${FRAMEWORKS}/${name}.framework`, identifier],
  [`${FRAMEWORKS}/${name}.framework/Versions/A/${name}`, identifier],
];
const helper = (kind) => {
  const name = `${PRODUCT} Helper${kind && ` (${kind})`}`;
  const identifier = [IDENTIFIER, 'helper', kind].filter(Boolean).join('.');
  return [
    [`${FRAMEWORKS}/${name}.app`, identifier],
    [`${FRAMEWORKS}/${name}.app/Contents/MacOS/${name}`, identifier],
  ];
};

export const NAMES = new Map([
  [`Contents/MacOS/${PRODUCT}`, IDENTIFIER],
  [ENGINE, ENGINE_IDENTIFIER],
  [`Contents/Resources/app.asar.unpacked/${DATABASE_MODULE}`, 'darwin-arm64'],
  ...['', 'GPU', 'Plugin', 'Renderer'].flatMap(helper),
  ...framework('Electron Framework', 'com.github.Electron.framework'),
  ...framework('Mantle', 'com.electron.mantle'),
  ...framework('ReactiveObjC', 'com.electron.reactive'),
  ...framework('Squirrel', 'com.github.Squirrel'),
  [`${ELECTRON}/Versions/A/Helpers/app_shim_loader`, 'app_shim_loader'],
  [
    `${ELECTRON}/Versions/A/Helpers/chrome_crashpad_handler`,
    'chrome_crashpad_handler',
  ],
  [`${ELECTRON}/Versions/A/Libraries/libffmpeg.dylib`, 'libffmpeg'],
  [
    `${ELECTRON}/Versions/A/Libraries/libvk_swiftshader.dylib`,
    'libvk_swiftshader',
  ],
  [`${FRAMEWORKS}/Squirrel.framework/Versions/A/Resources/ShipIt`, 'ShipIt'],
]);

/** What the shared signer takes for a program, by its first four bytes. */
const PROGRAMS = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca,
]);

async function isProgram(path) {
  const file = await open(path);
  try {
    const start = Buffer.alloc(4);
    const { bytesRead } = await file.read(start, 0, 4, 0);
    return bytesRead === 4 && PROGRAMS.has(start.readUInt32BE(0));
  } finally {
    await file.close();
  }
}

/** Everything in the app that the shared signer signs, from the inside out. */
export async function nestedIn(app) {
  const found = [];
  async function visit(path) {
    const stat = await lstat(path);
    if (stat.isDirectory()) {
      for (const name of await readdir(path)) await visit(join(path, name));
      if (path !== app && /\.(?:framework|app|xpc)$/u.test(path))
        found.push(relative(app, path));
    } else if (stat.isFile() && (await isProgram(path)))
      found.push(relative(app, path));
  }
  await visit(app);
  return found;
}

/**
 * Compares what was found with the list. Without a certificate, codesign adds a
 * number to a name that has no dot.
 */
export function assertNames(found, trial = false) {
  assert.deepEqual([...found.keys()].sort(), [...NAMES.keys()].sort());
  for (const [path, name] of found) {
    const given =
      trial && !name.includes('.') ? name.replace(/-[a-f0-9]{40}$/u, '') : name;
    assert.equal(given, NAMES.get(path));
  }
}

function nameOf(path) {
  const { status, stderr } = spawnSync(
    '/usr/bin/codesign',
    ['-d', '--verbose=2', path],
    {
      encoding: 'utf8',
    }
  );
  assert.equal(status, 0);
  const names = stderr
    .split('\n')
    .flatMap((line) => /^Identifier=(.+)$/u.exec(line)?.[1] ?? []);
  assert.equal(names.length, 1);
  return names[0];
}

export async function assertSignedNames(app) {
  const paths = await nestedIn(app);
  assertNames(new Map(paths.map((path) => [path, nameOf(join(app, path))])));
}

/**
 * Signs a copy without any certificate, the way the signer will, and reads the
 * names that come out. This way a wrong one stops the run before the first use
 * of the certificate. The copy is thrown away.
 */
export async function futureNames(app) {
  const folder = await mkdtemp(join(tmpdir(), 'nightly-names-'));
  try {
    const copy = join(folder, `${PRODUCT}.app`);
    const run = (command, ...args) =>
      execFileSync(command, args, { stdio: 'pipe' });
    run('/usr/bin/ditto', app, copy);
    const found = new Map();
    for (const path of await nestedIn(copy)) {
      const own = path === ENGINE ? ['--identifier', ENGINE_IDENTIFIER] : [];
      run(
        '/usr/bin/codesign',
        ...['--force', '--sign', '-', ...own, join(copy, path)]
      );
      found.set(path, nameOf(join(copy, path)));
    }
    return found;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export const assertFutureNames = async (app) =>
  assertNames(await futureNames(app), true);
