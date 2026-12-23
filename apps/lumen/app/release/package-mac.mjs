// Assembles an unsigned Lumen.app from a verified Electron runtime and the
// compiled Lumen executable. Signing happens elsewhere, without this code.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { turnOffDeveloperSwitches } from './fuses.mjs';

const [runtime, binary, output] = process.argv.slice(2).map((path) => resolve(path));
if (!runtime || !binary || !output) throw new Error('Usage: package-mac.mjs ELECTRON_APP LUMEN_BINARY OUTPUT_APP');
if (existsSync(output)) throw new Error('The output already exists');

const desktop = resolve(import.meta.dirname, '../desktop');
const { version } = JSON.parse(readFileSync(resolve(desktop, '../package.json'), 'utf8'));
const electron = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).devDependencies.electron;
const run = (command, args, options) => execFileSync(command, args, { encoding: 'utf8', ...options });
const plist = (path) => JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path]));

if (plist(join(runtime, 'Contents/Info.plist')).CFBundleShortVersionString !== electron) {
  throw new Error('Unexpected Electron version');
}
for (const file of [join(runtime, 'Contents/MacOS/Electron'), binary]) {
  if (run('/usr/bin/lipo', ['-archs', file]).trim() !== 'arm64') throw new Error('Unexpected architecture');
}

// Electron's download has both files beside Electron.app. They have to come with every copy.
const licences = { LICENSE: 'LICENSE.electron.txt', 'LICENSES.chromium.html': 'LICENSES.chromium.html' };
for (const file of Object.keys(licences)) {
  if (!existsSync(join(dirname(runtime), file))) throw new Error(`${file} is missing beside ${runtime}`);
}

run('/usr/bin/ditto', [runtime, output]);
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
  'lumen-icon.png', 'guardian.cjs', 'leave.cjs', 'main.cjs', 'memory.cjs', 'microphone.cjs', 'policy.cjs', 'preload.cjs', 'release-feed.cjs', 'release-key.json', 'release.cjs', 'service.cjs',
  'window.cjs', 'workshop.cjs',
]) copyFileSync(join(desktop, file), join(app, file));
run('/usr/bin/ditto', [binary, join(app, 'lumen-darwin-arm64')]);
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
run('/usr/bin/plutil', ['-convert', 'xml1', '-o', path, '-'], { input: JSON.stringify(info) });
console.log(`Assembled Lumen ${version} for macOS ${info.LSMinimumSystemVersion} or later`);
