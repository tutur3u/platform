import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFile,
  copyFile,
  mkdir,
  readFile,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { auditBundle } from './audit-bundle.mjs';
import { packMacosBundle, unpackMacosBundle } from './macos-bundle.mjs';
import { packageWindows } from './package-windows.mjs';
import { desktopBuildVersion } from './release-version.mjs';
import { withMacosSigning } from './sign-macos.mjs';
import { stageLocalInferenceMacos } from './stage-local-inference-macos.mjs';

const platform = process.env.DESKTOP_PLATFORM;
const runnerTemp = process.env.RUNNER_TEMP;
const run = process.env.GITHUB_RUN_ID;
if (!runnerTemp || !/^\d+$/.test(run ?? ''))
  throw new Error('CI runner required');
// Published builds receive the derived release version; dry runs use pubspec.
const version = desktopBuildVersion(
  await readFile('apps/mobile/pubspec.yaml', 'utf8'),
  process.env.DESKTOP_VERSION
);
// The Debian revision is the shared ledger build, so every run packaging one
// ledger entry emits the same package version; dry runs fall back to the run.
const build = process.env.DESKTOP_BUILD;
if (build !== undefined && build !== '' && !/^[1-9]\d{0,9}$/u.test(build))
  throw new Error('Invalid desktop ledger build');
const revision = build || run;
const output = join(runnerTemp, 'desktop-artifacts');
await mkdir(output, { recursive: true });
async function receipt(name, verification) {
  const bytes = await readFile(join(output, name));
  await writeFile(
    join(output, `verified-${platform}.json`),
    JSON.stringify({
      name,
      platform,
      verification,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      source: process.env.GITHUB_SHA,
      run,
    })
  );
}
if (platform === 'linux') {
  const bundle = resolve('apps/mobile/build/linux/x64/release/bundle');
  await auditBundle(bundle);
  execFileSync(
    process.execPath,
    [
      'scripts/desktop-deployment/package-linux.mjs',
      bundle,
      output,
      `${version}-${revision}`,
    ],
    { stdio: 'inherit' }
  );
  const packaged = execFileSync(
    'dpkg-deb',
    ['--field', join(output, 'Tuturuuu-linux-x64.deb'), 'Version'],
    { encoding: 'utf8' }
  ).trim();
  if (packaged !== `${version}-${revision}`)
    throw new Error(`Debian package reports version ${packaged}`);
  await receipt('Tuturuuu-linux-x64.deb', 'deb-package-verified');
} else if (platform === 'windows') {
  const bundle = resolve('apps/mobile/build/windows/x64/runner/Release');
  await auditBundle(bundle);
  const verification = packageWindows({
    bundle,
    output,
    version,
    env: process.env,
  });
  await receipt('Tuturuuu-windows-x64-setup.exe', verification);
} else if (platform === 'macos' && process.env.DESKTOP_STAGE === 'bundle') {
  // Compilation runs third-party build code, so this half never sees signing
  // credentials. The signing job accepts only the archive with this digest.
  const bundle = resolve(
    'apps/mobile/build/macos/Build/Products/Release-production/Tuturuuu.app'
  );
  await stageLocalInferenceMacos(bundle);
  for (const locale of ['en', 'vi']) {
    const destination = join(bundle, 'Contents/Resources', `${locale}.lproj`);
    await mkdir(destination, { recursive: true });
    await copyFile(
      `scripts/desktop-deployment/macos-localizations/${locale}.strings`,
      join(destination, 'InfoPlist.strings')
    );
  }
  await auditBundle(bundle);
  // Both architectures must actually exist before advertising a universal app.
  const architectures = execFileSync(
    'lipo',
    ['-archs', join(bundle, 'Contents/MacOS/Tuturuuu')],
    { encoding: 'utf8' }
  );
  if (!architectures.includes('arm64') || !architectures.includes('x86_64'))
    throw new Error('macOS beta must be universal');
  const sha256 = await packMacosBundle(
    bundle,
    join(runnerTemp, 'desktop-unsigned')
  );
  await appendFile(process.env.GITHUB_OUTPUT, `sha256=${sha256}\n`);
} else if (platform === 'macos' && process.env.DESKTOP_STAGE === 'sign') {
  const bundle = await unpackMacosBundle(
    join(runnerTemp, 'desktop-unsigned'),
    join(runnerTemp, 'desktop-bundle'),
    process.env.DESKTOP_BUNDLE_SHA256
  );
  await auditBundle(bundle);
  await withMacosSigning(async ({ signApp, notarize }) => {
    await signApp(bundle);
    const stage = join(runnerTemp, 'desktop-dmg');
    await mkdir(stage, { recursive: true });
    execFileSync('ditto', [bundle, join(stage, 'Tuturuuu.app')]);
    await symlink('/Applications', join(stage, 'Applications'));
    const dmg = join(output, 'Tuturuuu-macos-universal.dmg');
    execFileSync(
      'hdiutil',
      [
        'create',
        '-volname',
        'Tuturuuu Beta',
        '-srcfolder',
        stage,
        '-ov',
        '-format',
        'UDZO',
        dmg,
      ],
      { stdio: 'inherit' }
    );
    await notarize(dmg);
    await receipt(
      'Tuturuuu-macos-universal.dmg',
      'developer-id-notarized-stapled'
    );
  });
} else {
  throw new Error('Unsupported desktop platform or stage');
}
