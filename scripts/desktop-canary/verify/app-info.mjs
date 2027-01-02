import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../../apps/desktop/app');
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const builder = readJson('packaging/electron-builder.json');

export const PRODUCT = 'Tuturuuu (Canary)';
/** The name of the app's data folder and keychain entry. */
export const DATA_NAME = 'Tuturuuu Canary';
/** The same for a start with a switch, as the start check needs one. */
export const SWITCHED_DATA_NAME = 'Tuturuuu Canary Test';
export const IDENTIFIER = 'com.tuturuuu.desktop.canary';
export const ENTITLEMENTS = join(root, 'packaging/entitlements.mac.plist');
/** macOS keeps the engine's saved keys for this name. Never change it. */
export const ENGINE_IDENTIFIER = `${IDENTIFIER}.engine`;
/** Lumen's engine gets these and none of the app's: no camera, no microphone. */
export const ENGINE_ENTITLEMENTS = join(
  root,
  'packaging/entitlements.engine.plist'
);
export const { version: VERSION } = readJson('package.json');

const plistJson = (args, options) =>
  JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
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
export function assertInfo(info, version = VERSION) {
  const expected = {
    CFBundleIdentifier: IDENTIFIER,
    CFBundleName: PRODUCT,
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    CFBundleIconFile: 'icon.icns',
    ElectronSquirrelPreventDowngrades: true,
    LSFileQuarantineEnabled: true,
    NSCameraUsageDescription: builder.mac.extendInfo.NSCameraUsageDescription,
    NSMicrophoneUsageDescription:
      builder.mac.extendInfo.NSMicrophoneUsageDescription,
    NSAudioCaptureUsageDescription:
      builder.mac.extendInfo.NSAudioCaptureUsageDescription,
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
