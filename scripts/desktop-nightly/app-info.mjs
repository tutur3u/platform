import { stableInput } from './stable-input.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../apps/desktop/app');
const readJson = (path) => JSON.parse(readFileSync(stableInput(path), 'utf8'));
const builder = readJson('packaging/electron-builder.json');

export const PRODUCT = 'Tuturuuu';
/** The name of the app's data folder and keychain entry. */
export const DATA_NAME = 'Tuturuuu Desktop';
/** The same for a start with a switch, as the start check needs one. */
export const SWITCHED_DATA_NAME = `${DATA_NAME} Test`;
export const IDENTIFIER = 'com.tuturuuu.desktop';
export const ENTITLEMENTS = join(root, 'packaging/entitlements.mac.plist');
/** macOS keeps the engine's saved keys for this name. Never change it. */
export const ENGINE_IDENTIFIER = `${IDENTIFIER}.lumen`;
/** Lumen's engine gets these and none of the app's: no camera, no microphone. */
export const ENGINE_ENTITLEMENTS = join(
  root,
  'packaging/entitlements.engine.plist'
);
export const { version: VERSION } = readJson('package.json');
/**
 * The build: 10000 for 1.0.0, 10001 for 1.0.1, 10100 for 1.1.0. It rises with
 * the version. Earlier previews with this ID had 0.1.0 to 0.1.6 here, which macOS
 * takes for less than 1.
 */
export function buildOf(version) {
  const parts = version.split('.').map(Number);
  const [major, minor, patch] = parts;
  if (parts.length !== 3 || !(major >= 0 && minor < 100 && patch < 100))
    throw new Error('There is no build for this version');
  return String(major * 10_000 + minor * 100 + patch);
}

const plistJson = (args, options) =>
  JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', ...args], {
      encoding: 'utf8',
      ...options,
    })
  );
export const readPlist = (path) => plistJson([path]);
export const parsePlist = (input) => plistJson(['-'], { input });
export const readInfo = (app) => readPlist(join(app, 'Contents/Info.plist'));

/**
 * Electron ships its own usage descriptions, icon and network exception, so
 * each value is compared, not only looked for.
 */
export function assertInfo(
  info,
  version = VERSION,
  texts = builder.mac.extendInfo
) {
  // The pinned tree may be of an app that never captures the sound of the Mac.
  const sound = texts.NSAudioCaptureUsageDescription;
  const expected = {
    CFBundleIdentifier: IDENTIFIER,
    CFBundleName: PRODUCT,
    CFBundleShortVersionString: version,
    CFBundleVersion: buildOf(version),
    CFBundleIconFile: 'icon.icns',
    ElectronSquirrelPreventDowngrades: true,
    LSFileQuarantineEnabled: true,
    NSCameraUsageDescription: texts.NSCameraUsageDescription,
    NSMicrophoneUsageDescription: texts.NSMicrophoneUsageDescription,
    ...(sound && { NSAudioCaptureUsageDescription: sound }),
  };
  for (const [key, value] of Object.entries(expected))
    if (value === undefined || info[key] !== value)
      throw new Error(`Unexpected ${key} in Info.plist`);
  const schemes = (info.CFBundleURLTypes ?? []).flatMap(
    ({ CFBundleURLSchemes }) => CFBundleURLSchemes ?? []
  );
  if (schemes.join() !== IDENTIFIER)
    throw new Error('Unexpected URL schemes in Info.plist');
  if (
    JSON.stringify(info.NSAppTransportSecurity) !==
    '{"NSAllowsArbitraryLoads":false}'
  )
    throw new Error('Info.plist allows insecure update requests');
  const integrity = info.ElectronAsarIntegrity?.['Resources/app.asar'];
  if (
    integrity?.algorithm !== 'SHA256' ||
    !/^[a-f0-9]{64}$/u.test(integrity.hash ?? '')
  )
    throw new Error('Info.plist has no app integrity hash');
}
