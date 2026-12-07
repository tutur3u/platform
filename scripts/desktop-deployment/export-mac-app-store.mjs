#!/usr/bin/env node
// Exports a Mac App Store package from an ad-hoc signed Xcode archive with
// Xcode cloud signing. Xcode creates or reuses the Mac App Store profile and
// signs with Apple's cloud-managed distribution certificates, so no
// certificate or profile file exists on the runner.
//
//   export-mac-app-store.mjs <Runner.xcarchive> <output.pkg>
//   export-mac-app-store.mjs --rehearse <Runner.xcarchive>
//
// --rehearse stops before Xcode contacts Apple. It needs no API key.
// Required: RUNNER_TEMP, APPLE_TEAM_ID. The export also needs
// APP_STORE_CONNECT_API_KEY_ID, _ISSUER_ID and _PRIVATE_KEY_PATH.

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareAppBundle, signNestedCode } from './mac-app-store-bundle.mjs';
import {
  INHERITED_SANDBOX,
  MAC_APP_STORE_BUNDLE_ID,
  renderEntitlements,
  verifyProfile,
} from './mac-app-store-entitlements.mjs';

export function exportOptions(teamId) {
  return {
    method: 'app-store-connect',
    destination: 'export',
    signingStyle: 'automatic',
    teamID: teamId,
    manageAppVersionAndBuildNumber: false,
    uploadSymbols: true,
  };
}

/** Only the export step may touch the Apple account. */
export function exportArguments({ archive, exportPath, optionsPath, key }) {
  return [
    '-exportArchive',
    '-archivePath',
    archive,
    '-exportPath',
    exportPath,
    '-exportOptionsPlist',
    optionsPath,
    '-allowProvisioningUpdates',
    '-authenticationKeyPath',
    key.path,
    '-authenticationKeyID',
    key.id,
    '-authenticationKeyIssuerID',
    key.issuer,
  ];
}

/** xcodebuild echoes its arguments, and Actions logs are public. */
export function redact(text, values) {
  return values
    .filter(Boolean)
    .reduce((output, value) => output.replaceAll(value, '[redacted]'), text);
}

/** Enforces distribution installer/app identities and rejects ad-hoc signatures. */
export function verifySignatureOutput({ pkgSignature, appSignature, teamId }) {
  const escapedTeam = teamId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  if (
    !new RegExp(
      `(?:3rd Party Mac Developer Installer|Mac Installer Distribution):[^\\n]*\\(${escapedTeam}\\)`,
      'u'
    ).test(pkgSignature ?? '')
  )
    throw new Error(
      'Package is not signed with a Mac Installer Distribution certificate for this team'
    );
  if (/^Signature=adhoc$/mu.test(appSignature ?? ''))
    throw new Error('Exported app must not be ad-hoc signed');
  if (
    !new RegExp(
      `^Authority=(?:Apple Distribution|Mac App Distribution):[^\\n]*\\(${escapedTeam}\\)$`,
      'mu'
    ).test(appSignature ?? '') ||
    !new RegExp(`^TeamIdentifier=${escapedTeam}$`, 'mu').test(
      appSignature ?? ''
    )
  )
    throw new Error(
      'Exported app is not signed with an Apple Distribution certificate for this team'
    );
}

const quiet = (command, args) =>
  execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const quietCombined = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} failed (${result.status})`);
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
};
const plistJson = (path) =>
  JSON.parse(quiet('plutil', ['-convert', 'json', '-o', '-', path]));

async function writePlist(path, value) {
  const json = `${path}.json`;
  await writeFile(json, JSON.stringify(value), { mode: 0o600 });
  quiet('plutil', ['-convert', 'xml1', '-o', path, json]);
  await rm(json, { force: true });
}

async function signedEntitlements(app, work) {
  const path = join(work, 'signed.entitlements');
  await writeFile(path, quiet('codesign', ['-d', '--entitlements', ':-', app]));
  return plistJson(path);
}

async function verifyPackage(pkg, work, teamId) {
  const pkgSignature = quietCombined('pkgutil', ['--check-signature', pkg]);
  const expanded = join(work, 'expanded');
  quiet('pkgutil', ['--expand-full', pkg, expanded]);
  const found = quiet('find', [expanded, '-type', 'd', '-name', '*.app'])
    .split('\n')
    .filter((path) => path && !path.slice(0, -4).includes('.app/'));
  if (found.length !== 1) throw new Error('Expected one app in the package');
  const [app] = found;
  quiet('codesign', ['--verify', '--deep', '--strict', app]);
  const appSignature = quietCombined('codesign', ['-dvv', app]);
  verifySignatureOutput({ pkgSignature, appSignature, teamId });
  const info = plistJson(join(app, 'Contents/Info.plist'));
  if (
    info.CFBundleIdentifier !== MAC_APP_STORE_BUNDLE_ID ||
    info.ITSAppUsesNonExemptEncryption !== false ||
    !info.LSApplicationCategoryType
  )
    throw new Error('Exported app metadata is not Mac App Store ready');
  const archs = quiet('lipo', ['-archs', join(app, 'Contents/MacOS/Tuturuuu')]);
  if (!archs.includes('arm64') || !archs.includes('x86_64'))
    throw new Error('Exported Mac App Store binary must be universal');
  const entitlements = await signedEntitlements(app, work);
  if (
    entitlements['com.apple.security.app-sandbox'] !== true ||
    entitlements['com.apple.application-identifier'] !==
      `${teamId}.${MAC_APP_STORE_BUNDLE_ID}` ||
    entitlements['get-task-allow'] === true ||
    Object.keys(entitlements).some((key) =>
      key.startsWith('com.apple.security.cs.')
    )
  )
    throw new Error('Signed entitlements are not Mac App Store ready');
  const profile = join(work, 'embedded.plist');
  await writeFile(
    profile,
    quiet('security', [
      'cms',
      '-D',
      '-i',
      join(app, 'Contents/embedded.provisionprofile'),
    ])
  );
  verifyProfile(plistJson(profile), entitlements, { teamId });
}

async function main(args) {
  const rehearse = args[0] === '--rehearse';
  const [archiveArgument, pkgArgument] = rehearse ? args.slice(1) : args;
  const required = ['RUNNER_TEMP', 'APPLE_TEAM_ID'];
  if (!rehearse)
    required.push(
      'APP_STORE_CONNECT_API_KEY_ID',
      'APP_STORE_CONNECT_ISSUER_ID',
      'APP_STORE_CONNECT_PRIVATE_KEY_PATH'
    );
  if (
    !archiveArgument ||
    (!rehearse && !pkgArgument) ||
    required.some((name) => !process.env[name])
  )
    throw new Error('Mac App Store export inputs are incomplete');

  const teamId = process.env.APPLE_TEAM_ID;
  const archive = resolve(archiveArgument);
  const app = join(archive, 'Products/Applications/Tuturuuu.app');
  const work = join(process.env.RUNNER_TEMP, 'mac-app-store-export');
  try {
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true, mode: 0o700 });

    const entitlements = renderEntitlements(
      plistJson('apps/mobile/macos/Runner/AppStore.entitlements'),
      { teamId }
    );
    const appEntitlements = join(work, 'app.entitlements');
    const inherited = join(work, 'inherited.entitlements');
    await writePlist(appEntitlements, entitlements);
    await writePlist(inherited, INHERITED_SANDBOX);
    await prepareAppBundle(app, plistJson(join(app, 'Contents/Info.plist')));

    // The export reads the entitlements to request from the archived
    // signature, so the ad-hoc signature carries the store entitlements.
    const sign = (path, file) =>
      quiet('codesign', [
        '--force',
        '--sign',
        '-',
        ...(file ? ['--entitlements', file] : []),
        path,
      ]);
    await signNestedCode(app, sign, inherited);
    sign(app, appEntitlements);
    quiet('codesign', ['--verify', '--deep', '--strict', app]);
    const archived = await signedEntitlements(app, work);
    if (archived['com.apple.security.app-sandbox'] !== true)
      throw new Error('Archived app is not sandboxed');
    if (rehearse) {
      process.stdout.write('Mac App Store archive is ready to export\n');
      return;
    }

    const optionsPath = join(work, 'ExportOptions.plist');
    await writePlist(optionsPath, exportOptions(teamId));
    const exportPath = join(work, 'export');
    const key = {
      path: process.env.APP_STORE_CONNECT_PRIVATE_KEY_PATH,
      id: process.env.APP_STORE_CONNECT_API_KEY_ID,
      issuer: process.env.APP_STORE_CONNECT_ISSUER_ID,
    };
    const result = spawnSync(
      'xcodebuild',
      exportArguments({ archive, exportPath, optionsPath, key }),
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    process.stdout.write(
      redact(`${result.stdout ?? ''}${result.stderr ?? ''}`, [
        key.path,
        key.id,
        key.issuer,
      ])
    );
    if (result.status !== 0) throw new Error('Xcode cloud signing failed');
    const packages = (await readdir(exportPath)).filter((name) =>
      name.endsWith('.pkg')
    );
    if (packages.length !== 1) throw new Error('Expected one exported package');
    const pkg = resolve(pkgArgument);
    await mkdir(resolve(pkg, '..'), { recursive: true });
    await copyFile(join(exportPath, packages[0]), pkg);
    await verifyPackage(pkg, work, teamId);
    process.stdout.write(`Mac App Store package ready: ${basename(pkg)}\n`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
