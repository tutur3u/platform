// Prepares a built Tuturuuu.app for the Mac App Store, shared by the vault
// certificate packaging and the Xcode cloud signing export.

import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  MAC_APP_STORE_BUNDLE_ID,
  machOKind,
} from './mac-app-store-entitlements.mjs';
import { stageLocalInferenceMacos } from './stage-local-inference-macos.mjs';

/** Checks store keys, then adds local inference libraries and localizations. */
export async function prepareAppBundle(app, info) {
  if (info.CFBundleIdentifier !== MAC_APP_STORE_BUNDLE_ID)
    throw new Error('Unexpected bundle identifier');
  if (info.ITSAppUsesNonExemptEncryption !== false)
    throw new Error('Export compliance key missing');
  if (!info.LSApplicationCategoryType) throw new Error('Category missing');
  await lstat(join(app, 'Contents/Resources', 'PrivacyInfo.xcprivacy'));

  await stageLocalInferenceMacos(app);
  for (const locale of ['en', 'vi']) {
    const destination = join(app, 'Contents/Resources', `${locale}.lproj`);
    await mkdir(destination, { recursive: true });
    await copyFile(
      `scripts/desktop-deployment/macos-localizations/${locale}.strings`,
      join(destination, 'InfoPlist.strings')
    );
  }
}

/**
 * Signs everything inside the app, inside-out: Mach-O files, then nested
 * bundles. The caller signs the app itself afterwards.
 */
export async function signNestedCode(app, sign, inheritedPath) {
  const main = join(app, 'Contents/MacOS', basename(app, '.app'));
  async function visit(path) {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      for (const name of await readdir(path)) await visit(join(path, name));
      if (path === app) return;
      if (/\.(?:app|xpc)$/u.test(path)) sign(path, inheritedPath);
      else if (/\.framework$/u.test(path)) sign(path);
      return;
    }
    if (!stat.isFile() || path === main) return;
    const kind = machOKind(await readFile(path));
    // Helper executables must inherit the parent sandbox to be accepted.
    if (kind === 'executable') sign(path, inheritedPath);
    else if (kind === 'library') sign(path);
  }
  await visit(app);
}
