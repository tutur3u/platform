import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  assertSignedEntitlements,
  signedEntitlementsXml,
} from '../../desktop-deployment/sign-macos.mjs';
import {
  ENGINE_ENTITLEMENTS,
  ENTITLEMENTS,
  IDENTIFIER,
  PRODUCT,
  parsePlist,
  readPlist,
} from './app-info.mjs';
import { DEVICE, DEVICE_ID } from '../native/device.mjs';
import { DATABASE_MODULE, ENGINE } from './contents.mjs';

export const TEAM = '8H6TTBD6T8';

const GRANTS = {
  'com.apple.security.cs.allow-jit': true,
  'com.apple.security.device.audio-input': true,
  'com.apple.security.device.camera': true,
};
const ENGINE_GRANTS = { 'com.apple.security.cs.allow-jit': true };
const HELPERS = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map(
  (kind) => `${PRODUCT} Helper${kind}.app`
);

/**
 * macOS lets an app read its saved sign-in key while it meets this
 * requirement, so it must name our team and app and not one exact build.
 */
export function assertRequirement(text, team, identifier = IDENTIFIER) {
  const rule = text.match(/^(?:# )?designated => (.+)$/mu)?.[1] ?? '';
  if (
    !rule.startsWith(`identifier "${identifier}" and anchor apple generic`) ||
    !/ certificate leaf\[subject\.OU\] = "?([A-Z0-9]{10})"?$/u.test(rule) ||
    rule.match(/"?([A-Z0-9]{10})"?$/u)[1] !== team ||
    /cdhash| or /u.test(rule)
  )
    throw new Error('Updates would not count as the same app');
}

/** Fails unless both entitlements files grant exactly the reviewed sets. */
export function assertEntitlementsFile(read = readPlist) {
  if (
    !isDeepStrictEqual(read(ENTITLEMENTS), GRANTS) ||
    !isDeepStrictEqual(read(ENGINE_ENTITLEMENTS), ENGINE_GRANTS)
  )
    throw new Error('Unreviewed entitlements');
}

const FRAMEWORK =
  'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
/** Electron looks for its switches behind this text in its own program. */
const FUSE_MARK = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const FUSES = [
  ['runAsNode', false],
  ['enableCookieEncryption', true],
  ['enableNodeOptionsEnvironmentVariable', false],
  ['enableNodeCliInspectArguments', false],
  ['enableEmbeddedAsarIntegrityValidation', true],
  ['onlyLoadAppFromAsar', true],
  ['loadBrowserProcessSpecificV8Snapshot', false],
  ['grantFileProtocolExtraPrivileges', false],
  // Electron's own setting for WebAssembly. The packager has no name for it.
  ['wasmTrapHandlers', true],
];

/**
 * The start check of the planner runs inside the app, so whoever changes the
 * app can remove it. These switches keep foreign code out before that. The
 * packager sets them, and this reads what is really in the finished app, also
 * the change that `packaging/compiled-code.mjs` made.
 */
export async function assertFuses(app) {
  const program = await readFile(join(app, FRAMEWORK));
  const found = [];
  for (
    let at = program.indexOf(FUSE_MARK);
    at >= 0;
    at = program.indexOf(FUSE_MARK, at + 1)
  ) {
    const [version, count] = program.subarray(at + FUSE_MARK.length);
    const start = at + FUSE_MARK.length + 2;
    const states = program.toString('latin1', start, start + count);
    found.push(`${version}:${states}`);
  }
  const wanted = FUSES.map(([, on]) => (on ? '1' : '0')).join('');
  if (found.join() !== `1:${wanted}`)
    throw new Error(
      `Unexpected switches in Electron: ${found.join() || 'none'}`
    );
  if (
    program.includes('NODE_DISABLE_COMPILE_CACHE') ||
    !program.includes('Disabled by NODE_COMPILE_CACHE\0') ||
    // By itself, and as long as before: this one switches it off.
    !program.includes(`\0${'NODE_COMPILE_CACHE'.padEnd(27, '\0')}`)
  )
    throw new Error('Electron would take compiled code from other folders');
}

/**
 * The shared signer verifies the outer app. This checks the same facts on the
 * app and every helper, because Chromium runs its code inside the helpers, and
 * on the database module, which macOS loads into the app itself. Lumen's engine
 * has to be ours too, with fewer grants than the app.
 */
export async function assertSignatures(
  app,
  team,
  { inspect = spawnSync, parse = parsePlist, receiver = false } = {}
) {
  await assertFuses(app);
  const frameworks = join(app, 'Contents/Frameworks');
  const helpers = (await readdir(frameworks)).filter((name) =>
    name.endsWith('.app')
  );
  if (HELPERS.some((name) => !helpers.includes(name)))
    throw new Error('A helper app is missing');
  const show = (path, ...args) => {
    const result = inspect('codesign', ['-d', ...args, path], {
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error('Unreadable signature');
    return result;
  };
  const assertOurs = (path) => {
    const details = show(path, '--verbose=4').stderr;
    if (
      !/^CodeDirectory .*flags=0x[0-9a-f]+\((?:[^)]*,)?runtime(?:,[^)]*)?\)/mu.test(
        details
      ) ||
      !/^Authority=Developer ID Application: /mu.test(details) ||
      !/^Timestamp=/mu.test(details) ||
      !details.split('\n').includes(`TeamIdentifier=${team}`)
    )
      throw new Error('A signature lacks the hardened runtime or our team');
  };
  assertOurs(
    join(app, 'Contents/Resources/app.asar.unpacked', DATABASE_MODULE)
  );
  const ofApp = [app, ...helpers.map((name) => join(frameworks, name))];
  for (const [path, grants] of [
    ...ofApp.map((path) => [path, GRANTS]),
    [join(app, ENGINE), ENGINE_GRANTS],
    ...(receiver
      ? [
          [join(app, 'Contents/Resources/updates/age'), {}],
          [join(app, DEVICE), {}],
        ]
      : []),
  ]) {
    assertOurs(path);
    if (receiver && (path === app || path === join(app, DEVICE)))
      assertRequirement(
        show(path, '-r-').stdout,
        team,
        path === app ? IDENTIFIER : DEVICE_ID
      );
    const xml = signedEntitlementsXml(
      show(path, '--entitlements', '-', '--xml'),
      Object.keys(grants)
    );
    assertSignedEntitlements(xml);
    if (!isDeepStrictEqual(parse(xml), grants))
      throw new Error('Unexpected signed entitlements');
  }
}
