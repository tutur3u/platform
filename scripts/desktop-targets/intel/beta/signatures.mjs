import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertSignedEntitlements } from '../../../desktop-deployment/sign-macos.mjs';
import { PRODUCT, parsePlist } from '../../../desktop-nightly/app-info.mjs';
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

import { assertFuses } from '../../../desktop-nightly/signature.mjs';

/**
 * The shared signer verifies the outer app. This checks the same facts on the
 * app and every helper, because Chromium runs its code inside the helpers, and
 * on the database module, which macOS loads into the app itself. Lumen's engine
 * has to be ours too, with fewer grants than the app.
 */
export async function assertSignatures(
  app,
  team,
  { inspect = spawnSync, parse = parsePlist } = {}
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
  ]) {
    assertOurs(path);
    const xml = show(path, '--entitlements', '-', '--xml').stdout;
    assertSignedEntitlements(xml);
    if (!isDeepStrictEqual(parse(xml), grants))
      throw new Error('Unexpected signed entitlements');
  }
}
