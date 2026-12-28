// Assembles an unsigned Lumen.app from a verified Electron runtime and the
// compiled Lumen executable. Signing happens elsewhere, without this code.
// Works on a Mac and on Linux, and makes the same files on both.
import { execFileSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { turnOffDeveloperSwitches } from './fuses.mjs';

const [runtime, binary, output] = process.argv.slice(2).map((path) => resolve(path));
if (!runtime || !binary || !output) throw new Error('Usage: package-mac.mjs ELECTRON_APP LUMEN_BINARY OUTPUT_APP');
if (existsSync(output)) throw new Error('The output already exists');

const desktop = resolve(import.meta.dirname, '../desktop');
const { version } = JSON.parse(readFileSync(resolve(desktop, '../package.json'), 'utf8'));
const electron = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).devDependencies.electron;
const python = (code, file, input) => execFileSync('/usr/bin/python3', ['-I', '-c', code, file], { encoding: 'utf8', input });
const plist = (path) => JSON.parse(python("import json, plistlib, sys; print(json.dumps(plistlib.load(open(sys.argv[1], 'rb'))))", path));
/** Copies a folder with its links and modes. */
const copy = (from, to) => execFileSync('cp', ['-RPp', from, to], { stdio: ['ignore', 'inherit', 'inherit'] });
/** Whether a program is for Apple silicon and nothing else. */
const forAppleSilicon = (file) => {
  const start = readFileSync(file).subarray(0, 8);
  return start.length === 8 && start.readUInt32LE(0) === 0xfeedfacf && start.readUInt32LE(4) === 0x0100000c;
};

const { CFBundleShortVersionString: found, LSMinimumSystemVersion: least } = plist(join(runtime, 'Contents/Info.plist'));
if (found !== electron) throw new Error('Unexpected Electron version');
// Installed copies read this before they take an update, so a release without it is none.
if (typeof least !== 'string' || !/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/.test(least)) throw new Error('Electron does not say which macOS it needs');
for (const file of [join(runtime, 'Contents/MacOS/Electron'), binary]) {
  if (!forAppleSilicon(file)) throw new Error('Unexpected architecture');
}

// Electron's download has both files beside Electron.app. They have to come with every copy.
const licences = { LICENSE: 'LICENSE.electron.txt', 'LICENSES.chromium.html': 'LICENSES.chromium.html' };
for (const file of Object.keys(licences)) {
  if (!existsSync(join(dirname(runtime), file))) throw new Error(`${file} is missing beside ${runtime}`);
}

copy(runtime, output);
const contents = join(output, 'Contents');
const resources = join(contents, 'Resources');
const app = join(resources, 'app');
turnOffDeveloperSwitches(join(contents, 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework'));
// Electron counts an app as packaged once its executable has another name.
renameSync(join(contents, 'MacOS/Electron'), join(contents, 'MacOS/Lumen'));
mkdirSync(app);
for (const [file, name] of Object.entries(licences)) copyFileSync(join(dirname(runtime), file), join(resources, name));
copyFileSync(join(desktop, 'Lumen.icns'), join(resources, 'Lumen.icns'));
// Compiled from Lumen.icon, so macOS draws the background, edge and tint itself. Older versions use the .icns.
copyFileSync(join(desktop, 'Assets.car'), join(resources, 'Assets.car'));
for (const file of [
  'lumen-icon.png', 'downloads.cjs', 'leave.cjs', 'main.cjs', 'memory.cjs', 'microphone.cjs', 'needs.cjs', 'notice.cjs', 'offer.cjs', 'policy.cjs', 'preload.cjs', 'release-feed.cjs', 'release-key.json', 'release.cjs', 'service.cjs',
  'upgrade.cjs', 'upgrade-to.json', 'window.cjs', 'workshop.cjs',
]) copyFileSync(join(desktop, file), join(app, file));
copyFileSync(binary, join(app, 'lumen-darwin-arm64'));
chmodSync(join(app, 'lumen-darwin-arm64'), 0o755);
writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'lumen', productName: 'Lumen', version, main: 'main.cjs' }));

const path = join(contents, 'Info.plist');
const info = plist(path);
for (const key of [
  'CFBundleIconName', 'CFBundleURLTypes', 'CFBundleDocumentTypes', 'UTExportedTypeDeclarations',
  'UTImportedTypeDeclarations', 'ElectronAsarIntegrity', 'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription', 'NSCameraUsageDescription',
  'NSMicrophoneUsageDescription',
]) delete info[key];
Object.assign(info, {
  CFBundleDisplayName: 'Lumen',
  CFBundleExecutable: 'Lumen',
  CFBundleIconFile: 'Lumen.icns',
  CFBundleIconName: 'Lumen',
  CFBundleIdentifier: 'com.tuturuuu.lumen',
  CFBundleName: 'Lumen',
  CFBundleShortVersionString: version,
  CFBundleVersion: version,
  LSApplicationCategoryType: 'public.app-category.productivity',
  NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
  NSHumanReadableCopyright: 'Tuturuuu',
});
python("import json, plistlib, sys; plistlib.dump(json.load(sys.stdin), open(sys.argv[1], 'wb'))", path, JSON.stringify(info));
console.log(`Assembled Lumen ${version} for macOS ${info.LSMinimumSystemVersion} or later`);
