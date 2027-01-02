// Reads a finished Tuturuuu (Nightly) without starting it, before and after signing.
// Another app, another update address or an unexpected program stops it. Errors
// name only the check, because the log of the run is public.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import {
  assertSignedEntitlements,
  signedEntitlementsXml,
} from '../desktop-deployment/sign-macos.mjs';
import {
  ENGINE_ENTITLEMENTS,
  ENTITLEMENTS,
  parsePlist,
  readInfo,
  readPlist,
} from '../desktop-canary/verify/app-info.mjs';
import {
  assertContents,
  DATABASE_MODULE,
  ENGINE,
} from '../desktop-canary/verify/contents.mjs';
import {
  assertEntitlementsFile,
  assertFuses,
  assertRequirement,
  TEAM,
} from '../desktop-canary/verify/signature.mjs';
import {
  DATA_NAME,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  PRODUCT,
  sha256,
} from './contract.mjs';
import { archiveOf } from '../desktop-dev/audit.mjs';
import {
  approvedNews,
  assertApproved,
  buildsIn,
  earlierBuilds,
  shown,
} from './news.mjs';
import { engine, versionOfEngine } from './engine-pin.mjs';
import { assertComplete } from './licences.mjs';
import { assertFutureNames, assertSignedNames, NAMES } from './names.mjs';

export { ENGINE, ENGINE_ENTITLEMENTS, ENTITLEMENTS };

const GUARDIAN = 'Contents/Resources/lumen/guardian.cjs';
const OURS = [
  'Contents/Resources/LICENSE.electron.txt',
  'Contents/Resources/LICENSES.chromium.html',
  'Contents/Resources/app.asar',
  `Contents/Resources/app.asar.unpacked/${DATABASE_MODULE}`,
  'Contents/Resources/icon.icns',
  GUARDIAN,
  ENGINE,
];
const HELPERS = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map(
  (kind) => `Contents/Frameworks/${PRODUCT} Helper${kind}.app`
);
/**
 * The packager signs without a certificate to set the switches of Electron, so
 * every bundle has its seal from the start. Our signature replaces each one.
 */
const SEALS = new Set(
  [
    'Contents',
    ...HELPERS.map((name) => `${name}/Contents`),
    ...['Electron Framework', 'Mantle', 'ReactiveObjC', 'Squirrel'].map(
      (name) => `Contents/Frameworks/${name}.framework/Versions/A`
    ),
  ].map((folder) => `${folder}/_CodeSignature/CodeResources`)
);
/** What Apple hands out for a notarized app. */
const TICKET = 'Contents/CodeResources';

/** Electron's own files, from the reviewed list of Canary under Nightly's name. */
export const electronFiles = () =>
  readFileSync(
    new URL('../desktop-canary/verify/electron-files.txt', import.meta.url),
    'utf8'
  )
    .trimEnd()
    .replaceAll('Tuturuuu (Canary)', PRODUCT)
    .split('\n');

/** The signer signs every program that it finds, so each file has to be known. */
export function assertKnown(found, phase) {
  const wanted = new Set([...electronFiles(), ...OURS]);
  if (phase === 'built') wanted.delete(ENGINE);
  const files = found.filter(
    (path) => !SEALS.has(path) && !(phase === 'signed' && path === TICKET)
  );
  assert.deepEqual([...files].sort(), [...wanted].sort());
}

async function filesIn(folder) {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  return Promise.all(
    entries
      .filter((entry) => !entry.isDirectory())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        const name = relative(folder, path);
        return entry.isSymbolicLink()
          ? `${name} -> ${await readlink(path)}`
          : name;
      })
  );
}

export function assertInfo(info, build) {
  for (const [key, value] of Object.entries({
    CFBundleIdentifier: IDENTIFIER,
    CFBundleName: PRODUCT,
    CFBundleExecutable: PRODUCT,
    CFBundleIconFile: 'icon.icns',
    TuturuuuBuild: build,
    TuturuuuLocalDev: undefined,
    LumenDataFormat: engine.lumenFormat,
    ElectronSquirrelPreventDowngrades: true,
    LSFileQuarantineEnabled: true,
  }))
    assert.equal(info[key], value, key);
  const links = (info.CFBundleURLTypes ?? []).flatMap(
    ({ CFBundleURLSchemes }) => CFBundleURLSchemes ?? []
  );
  assert.deepEqual(links, [IDENTIFIER]);
  assert.deepEqual(info.NSAppTransportSecurity, {
    NSAllowsArbitraryLoads: false,
  });
  assert.deepEqual(Object.keys(info.ElectronAsarIntegrity ?? {}), [
    'Resources/app.asar',
  ]);
  assert.equal(
    info.ElectronAsarIntegrity['Resources/app.asar'].algorithm,
    'SHA256'
  );
}

/** Nightly has its own identity, storage and feed. */
export function assertConfig(text) {
  for (const [name, value] of Object.entries({
    BUNDLE_ID: `'${IDENTIFIER}'`,
    PROTOCOL_SCHEME: `'${IDENTIFIER}'`,
    PRODUCT_NAME: `'${PRODUCT}'`,
    DATA_NAME: `'${DATA_NAME}'`,
    SWITCHED_DATA_NAME: `'${DATA_NAME} Test'`,
    UPDATE_RELEASES_URL: "'https://tuturuuu.com/desktop/nightly/'",
    UPDATE_FEED_URL: '`${UPDATE_RELEASES_URL}latest/releases.json`',
    DOWNLOAD_URL: 'UPDATE_RELEASES_URL',
    BROWSER_SIGN_IN_READY: 'false',
  })) {
    const found = [
      ...text.matchAll(
        new RegExp(`^(?:export )?const ${name} = (.+);$`, 'gmu')
      ),
    ];
    assert.deepEqual(
      found.map((match) => match[1]),
      [value],
      name
    );
  }
}

/** What Nightly alone has, and what it leaves alone on this Mac. */
export function assertNightly(read) {
  const main = read('dist/main/main.js');
  assert.ok(main.includes("'./no-dev.js'"));
  assert.ok(main.includes('setAsDefaultProtocolClient'));
  assert.match(read('dist/main/lumen-start.js'), /^ +keychain: isPackaged,$/mu);
  assert.match(
    read('dist/shared/news/entries.js'),
    /^export const CHANNEL = 'nightly';$/mu
  );
}

/** The app starts its engine only with these two, which the signer writes. */
export function assertEngineRecord(info, phase, program) {
  const record = [info.TuturuuuEngineSHA256, info.TuturuuuEngineCDHash];
  if (phase !== 'signed')
    return assert.deepEqual(record, [undefined, undefined]);
  assert.equal(record[0], sha256(readFileSync(program)));
  assert.equal(record[1], codeHashOf(program));
}

/** What macOS has to accept for one name, as every later build has to meet it. */
export const ruleOf = (identifier) =>
  [
    'anchor apple generic',
    `identifier "${identifier}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    `certificate leaf[subject.OU] = "${TEAM}"`,
  ].join(' and ');

function show(path, ...args) {
  const result = spawnSync('/usr/bin/codesign', ['-d', ...args, path], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  return result;
}

/** The code hash that macOS gives the program, from the signature it has. */
export function codeHashOf(program) {
  const found = show(program, '--verbose=4')
    .stderr.split('\n')
    .flatMap((line) => /^CDHash=([a-f0-9]{40})$/u.exec(line)?.[1] ?? []);
  assert.equal(found.length, 1);
  return found[0];
}

function assertSigned(app) {
  const grants = readPlist(ENTITLEMENTS);
  const engineGrants = readPlist(ENGINE_ENTITLEMENTS);
  const program = join(app, ENGINE);
  const helpers = HELPERS.map((name) => join(app, name));
  const nested = [...NAMES.keys()].map((name) => join(app, name));
  for (const path of [app, ...nested]) {
    const details = show(path, '--verbose=4').stderr;
    assert.match(
      details,
      /^CodeDirectory .*flags=0x[0-9a-f]+\((?:[^)]*,)?runtime(?:,[^)]*)?\)/mu
    );
    assert.match(details, /^Authority=Developer ID Application: /mu);
    assert.match(details, /^Timestamp=/mu);
    assert.ok(details.split('\n').includes(`TeamIdentifier=${TEAM}`));
  }
  for (const [path, wanted] of [
    [program, engineGrants],
    ...[app, ...helpers].map((one) => [one, grants]),
  ]) {
    const xml = signedEntitlementsXml(
      show(path, '--entitlements', '-', '--xml'),
      Object.keys(wanted)
    );
    assertSignedEntitlements(xml);
    assert.ok(isDeepStrictEqual(parsePlist(xml), wanted));
  }
  // macOS lets a later build read a saved key while it meets this requirement.
  for (const [path, identifier] of [
    [app, IDENTIFIER],
    [program, ENGINE_IDENTIFIER],
  ]) {
    assertRequirement(show(path, '-r-').stdout, TEAM, identifier);
    execFileSync(
      '/usr/bin/codesign',
      ['--verify', '--deep', '--strict', '-R', `=${ruleOf(identifier)}`, path],
      { stdio: 'pipe' }
    );
  }
}

/** The app shows the licences and the source links of the engine that it gets. */
export function assertLicences(read, program = engine.sha256) {
  const list = JSON.parse(read('dist/pages/list.json'));
  assert.deepEqual(list['/assets/licences.js'], {
    file: 'assets/licences.js',
    type: 'text/javascript; charset=utf-8',
  });
  assertComplete(read('dist/pages/assets/licences.js'), program);
}

/** `built` has no engine yet, `whole` has it, and `signed` is finished. */
export async function inspect(app, { source, build }, phase) {
  assert.ok(['built', 'whole', 'signed'].includes(phase));
  let check = 'bundle';
  try {
    await auditBundle(app);
    check = 'files';
    assertKnown(await filesIn(app), phase);
    check = 'archive-layout';
    await assertContents(app);
    check = 'fuses';
    await assertFuses(app);
    check = 'entitlements';
    assertEntitlementsFile();
    check = 'app-info';
    const info = readInfo(app);
    assertInfo(info, build);
    check = 'archive';
    const bytes = await readFile(join(app, 'Contents/Resources/app.asar'));
    const read = archiveOf(
      bytes,
      info.ElectronAsarIntegrity['Resources/app.asar'].hash
    );
    check = 'licences';
    assertLicences(read);
    check = 'configuration';
    assertConfig(read('dist/main/config.js'));
    check = 'source';
    const made = read('dist/shared/build.js');
    const record = JSON.stringify({
      commit: source,
      engine: versionOfEngine(),
      format: Number(engine.lumenFormat),
    });
    assert.equal(
      made
        .split('\n')
        .find((line) => line.startsWith('export const SOURCE = '))
        ?.replaceAll(' ', ''),
      'exportconstSOURCE=' + record + ';'
    );
    check = 'edition';
    assertNightly(read);
    check = 'news';
    const news = approvedNews({ source, build });
    const [latest, ...rest] = buildsIn(read('dist/shared/news/built.js'));
    assertApproved(latest, news, build);
    assert.deepEqual(
      [latest, ...rest],
      shown(latest, earlierBuilds(news, build))
    );
    assert.equal(info.CFBundleShortVersionString, news.version);
    check = 'engine';
    if (phase === 'whole')
      assert.equal(sha256(await readFile(join(app, ENGINE))), engine.sha256);
    assertEngineRecord(info, phase, join(app, ENGINE));
    check = 'names';
    if (phase === 'whole') await assertFutureNames(app);
    if (phase === 'signed') await assertSignedNames(app);
    check = 'signatures';
    if (phase === 'signed') assertSigned(app);
    return sha256(bytes);
  } catch {
    throw new Error(`Nightly check failed at ${check}`);
  }
}
