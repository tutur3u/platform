import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertSignedEntitlements } from '../desktop-deployment/sign-macos.mjs';
import {
  ENTITLEMENTS,
  IDENTIFIER,
  PRODUCT,
  parsePlist,
  readPlist,
} from './app-info.mjs';

export const TEAM = '8H6TTBD6T8';

const GRANTS = {
  'com.apple.security.cs.allow-jit': true,
  'com.apple.security.device.audio-input': true,
  'com.apple.security.device.camera': true,
};
const HELPERS = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map(
  (kind) => `${PRODUCT} Helper${kind}.app`
);

/**
 * macOS lets an app read its saved sign-in key while it meets this
 * requirement, so it must name our team and app and not one exact build.
 */
export function assertRequirement(text, team) {
  const rule = text.match(/^(?:# )?designated => (.+)$/mu)?.[1] ?? '';
  if (
    !rule.startsWith(`identifier "${IDENTIFIER}" and anchor apple generic`) ||
    !/ certificate leaf\[subject\.OU\] = "?([A-Z0-9]{10})"?$/u.test(rule) ||
    rule.match(/"?([A-Z0-9]{10})"?$/u)[1] !== team ||
    /cdhash| or /u.test(rule)
  )
    throw new Error('Updates would not count as the same app');
}

/** Fails unless the entitlements file grants exactly the reviewed set. */
export function assertEntitlementsFile(read = readPlist) {
  if (!isDeepStrictEqual(read(ENTITLEMENTS), GRANTS))
    throw new Error('Unreviewed entitlements');
}

/**
 * The shared signer verifies the outer app. This checks the same facts on the
 * app and every helper, because Chromium runs its code inside the helpers.
 */
export async function assertSignatures(
  app,
  team,
  { inspect = spawnSync, parse = parsePlist } = {}
) {
  const frameworks = join(app, 'Contents/Frameworks');
  const helpers = (await readdir(frameworks)).filter((name) =>
    name.endsWith('.app')
  );
  if (HELPERS.some((name) => !helpers.includes(name)))
    throw new Error('A helper app is missing');
  for (const path of [app, ...helpers.map((name) => join(frameworks, name))]) {
    const show = (...args) => {
      const result = inspect('codesign', ['-d', ...args, path], {
        encoding: 'utf8',
      });
      if (result.status !== 0) throw new Error('Unreadable signature');
      return result;
    };
    const details = show('--verbose=4').stderr;
    if (
      !/^CodeDirectory .*flags=0x[0-9a-f]+\((?:[^)]*,)?runtime(?:,[^)]*)?\)/mu.test(
        details
      ) ||
      !/^Authority=Developer ID Application: /mu.test(details) ||
      !/^Timestamp=/mu.test(details) ||
      !details.split('\n').includes(`TeamIdentifier=${team}`)
    )
      throw new Error('A signature lacks the hardened runtime or our team');
    const xml = show('--entitlements', '-', '--xml').stdout;
    assertSignedEntitlements(xml);
    if (!isDeepStrictEqual(parse(xml), GRANTS))
      throw new Error('Unexpected signed entitlements');
  }
}
