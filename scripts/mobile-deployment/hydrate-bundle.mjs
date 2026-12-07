#!/usr/bin/env node

import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const EXPECTED_ANDROID_PACKAGE = 'com.tuturuuu.app.mobile';
const EXPECTED_IOS_BUNDLE = 'com.tuturuuu.app.mobile';
const EXPECTED_PLAY_TRACK = 'internal';

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const entry = argv[index];
    if (!entry.startsWith('--')) {
      continue;
    }

    args[entry.slice(2)] = argv[index + 1];
    index += 1;
  }

  return args;
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function addMask(value) {
  if (value) {
    const escaped = String(value)
      .replaceAll('%', '%25')
      .replaceAll('\r', '%0D')
      .replaceAll('\n', '%0A');
    process.stdout.write(`::add-mask::${escaped}\n`);
  }
}

function exportEnv(name, value, collector) {
  if (collector) {
    collector[name] = value ?? '';
    return;
  }
  if (!process.env.GITHUB_ENV) {
    return;
  }

  const delimiter = `MOBILE_DEPLOY_${randomUUID()}`;
  appendFileSync(process.env.GITHUB_ENV, `${name}<<${delimiter}\n`);
  appendFileSync(process.env.GITHUB_ENV, `${value ?? ''}\n`);
  appendFileSync(process.env.GITHUB_ENV, `${delimiter}\n`);
}

async function writeSecureFile(path, buffer) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, buffer, { mode: 0o600 });
  await chmod(path, 0o600);
}

async function writeBundleFile(bundle, kind, path) {
  const file = bundle.files[kind];
  if (!file) {
    fail(`Missing bundle file: ${kind}`);
  }

  const buffer = Buffer.from(file.base64, 'base64');
  if (buffer.byteLength !== file.size || sha256Hex(buffer) !== file.sha256) {
    fail(`SHA-256 mismatch for ${kind}`);
  }

  await writeSecureFile(path, buffer);
  return path;
}

function maskScalars(bundle) {
  for (const value of Object.values(bundle.scalarValues ?? {})) {
    addMask(value);
  }

  for (const line of String(bundle.envFile ?? '').split(/\r?\n/u)) {
    const separator = line.indexOf('=');
    if (separator > 0) {
      addMask(line.slice(separator + 1));
    }
  }
}

function validateBundleIdentity(bundle, platform) {
  if (bundle.environment !== 'production') {
    fail('Bundle environment must be production');
  }

  if (bundle.platform !== platform) {
    fail(`Bundle platform must be ${platform}`);
  }

  if (platform === 'android') {
    if (
      bundle.scalarValues.GOOGLE_PLAY_PACKAGE_NAME !== EXPECTED_ANDROID_PACKAGE
    ) {
      fail(`GOOGLE_PLAY_PACKAGE_NAME must be ${EXPECTED_ANDROID_PACKAGE}`);
    }

    if (bundle.scalarValues.GOOGLE_PLAY_TRACK !== EXPECTED_PLAY_TRACK) {
      fail(`GOOGLE_PLAY_TRACK must be ${EXPECTED_PLAY_TRACK}`);
    }
  }

  if (
    platform === 'ios' &&
    bundle.scalarValues.APPLE_BUNDLE_ID !== EXPECTED_IOS_BUNDLE
  ) {
    fail(`APPLE_BUNDLE_ID must be ${EXPECTED_IOS_BUNDLE}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const platform = args.platform;
  const bundlePath = args.bundle;
  const envJsonPath = args['env-json'] ? resolve(args['env-json']) : null;
  const envCollector = envJsonPath ? {} : null;
  const emitEnv = (name, value) => exportEnv(name, value, envCollector);
  const mobileRoot = resolve(args['mobile-root'] || process.cwd());
  const runnerTemp = resolve(
    process.env.RUNNER_TEMP || join(mobileRoot, '.tmp')
  );

  if (platform !== 'android' && platform !== 'ios') {
    fail('--platform must be android or ios');
  }

  if (!bundlePath) {
    fail('--bundle is required');
  }

  const bundle = JSON.parse(await readFile(bundlePath, 'utf8'));
  validateBundleIdentity(bundle, platform);
  maskScalars(bundle);

  await writeSecureFile(
    join(mobileRoot, '.env.github'),
    Buffer.from(bundle.envFile)
  );

  if (platform === 'android') {
    await writeBundleFile(
      bundle,
      'android_google_services_json',
      join(mobileRoot, 'android/app/src/production/google-services.json')
    );
    const keystorePath = await writeBundleFile(
      bundle,
      'android_upload_keystore',
      join(runnerTemp, 'mobile-deployment/android-upload-keystore.jks')
    );
    const playServiceAccountPath = await writeBundleFile(
      bundle,
      'google_play_service_account_json',
      join(runnerTemp, 'mobile-deployment/google-play-service-account.json')
    );

    emitEnv(
      'ANDROID_KEYSTORE_ALIAS',
      bundle.scalarValues.ANDROID_KEYSTORE_ALIAS
    );
    emitEnv(
      'ANDROID_KEYSTORE_PASSWORD',
      bundle.scalarValues.ANDROID_KEYSTORE_PASSWORD
    );
    emitEnv(
      'ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD',
      bundle.scalarValues.ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD
    );
    emitEnv('ANDROID_KEYSTORE_PATH', keystorePath);
    emitEnv('GOOGLE_PLAY_PACKAGE_NAME', EXPECTED_ANDROID_PACKAGE);
    emitEnv('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH', playServiceAccountPath);
    emitEnv('GOOGLE_PLAY_TRACK', EXPECTED_PLAY_TRACK);
    if (envJsonPath)
      await writeSecureFile(
        envJsonPath,
        Buffer.from(`${JSON.stringify(envCollector)}\n`)
      );
    return;
  }

  await writeBundleFile(
    bundle,
    'ios_google_service_info_plist',
    join(mobileRoot, 'ios/Runner/GoogleService-Info-production.plist')
  );
  await writeBundleFile(
    bundle,
    'ios_google_service_info_plist',
    join(mobileRoot, 'ios/Runner/GoogleService-Info.plist')
  );
  const p12Path = await writeBundleFile(
    bundle,
    'apple_distribution_certificate_p12',
    join(runnerTemp, 'mobile-deployment/apple-distribution.p12')
  );
  const profilePath = await writeBundleFile(
    bundle,
    'apple_app_store_provisioning_profile',
    join(runnerTemp, 'mobile-deployment/app-store.mobileprovision')
  );
  const keyId = bundle.scalarValues.APP_STORE_CONNECT_API_KEY_ID;
  if (!/^[A-Z0-9]{10}$/u.test(keyId ?? '')) {
    fail(
      'APP_STORE_CONNECT_API_KEY_ID must contain 10 uppercase letters or digits'
    );
  }
  const privateKeysDirectory = join(
    runnerTemp,
    'mobile-deployment/private_keys'
  );
  const p8Path = await writeBundleFile(
    bundle,
    'app_store_connect_private_key_p8',
    join(privateKeysDirectory, `AuthKey_${keyId}.p8`)
  );

  emitEnv('APPLE_BUNDLE_ID', EXPECTED_IOS_BUNDLE);
  emitEnv(
    'APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD',
    bundle.scalarValues.APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD
  );
  emitEnv('APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH', p12Path);
  emitEnv('APPLE_PROVISIONING_PROFILE_PATH', profilePath);
  emitEnv('APPLE_TEAM_ID', bundle.scalarValues.APPLE_TEAM_ID);
  emitEnv('APP_STORE_CONNECT_API_KEY_ID', keyId);
  emitEnv(
    'APP_STORE_CONNECT_ISSUER_ID',
    bundle.scalarValues.APP_STORE_CONNECT_ISSUER_ID
  );
  emitEnv('APP_STORE_CONNECT_PRIVATE_KEY_PATH', p8Path);
  emitEnv('API_PRIVATE_KEYS_DIR', privateKeysDirectory);
  await hydrateAppleWatchProfiles(bundle, runnerTemp, emitEnv);
  await hydrateMacAppStore(bundle, runnerTemp, emitEnv);
  if (envJsonPath)
    await writeSecureFile(
      envJsonPath,
      Buffer.from(`${JSON.stringify(envCollector)}\n`)
    );
}

const APPLE_WATCH_PROFILE_FILES = [
  'apple_watch_app_store_provisioning_profile',
  'apple_watch_widgets_app_store_provisioning_profile',
];

async function hydrateAppleWatchProfiles(bundle, runnerTemp, emitEnv) {
  const present = APPLE_WATCH_PROFILE_FILES.filter(
    (kind) => bundle.files[kind]
  );
  if (present.length === 0) {
    emitEnv('APPLE_WATCH_PROFILES_READY', 'false');
    return;
  }
  if (present.length !== APPLE_WATCH_PROFILE_FILES.length) {
    fail('Apple Watch provisioning profile bundle entries are incomplete');
  }
  const watchAppPath = await writeBundleFile(
    bundle,
    'apple_watch_app_store_provisioning_profile',
    join(runnerTemp, 'mobile-deployment/watch-app-store.mobileprovision')
  );
  const watchWidgetsPath = await writeBundleFile(
    bundle,
    'apple_watch_widgets_app_store_provisioning_profile',
    join(runnerTemp, 'mobile-deployment/watch-widgets-store.mobileprovision')
  );
  emitEnv('APPLE_WATCH_PROVISIONING_PROFILE_PATH', watchAppPath);
  emitEnv('APPLE_WATCH_WIDGETS_PROVISIONING_PROFILE_PATH', watchWidgetsPath);
  emitEnv('APPLE_WATCH_PROFILES_READY', 'true');
}

// The Mac App Store reuses the Apple Distribution identity and API key above.
// Its installer identity and macOS profile are optional bundle entries; the
// macOS store job stays a no-op until all three are present.
const MAC_APP_STORE_FILES = [
  'apple_mac_installer_certificate_p12',
  'apple_mac_app_store_provisioning_profile',
];

async function hydrateMacAppStore(bundle, runnerTemp, emitEnv) {
  const password = bundle.scalarValues.APPLE_MAC_INSTALLER_CERTIFICATE_PASSWORD;
  const present = MAC_APP_STORE_FILES.filter((kind) => bundle.files[kind]);
  if (present.length === 0 && !password) {
    emitEnv('MAC_APP_STORE_READY', 'false');
    return;
  }
  if (present.length !== MAC_APP_STORE_FILES.length || !password) {
    fail('Mac App Store bundle entries are incomplete');
  }
  const installerPath = await writeBundleFile(
    bundle,
    'apple_mac_installer_certificate_p12',
    join(runnerTemp, 'mobile-deployment/apple-mac-installer.p12')
  );
  const profilePath = await writeBundleFile(
    bundle,
    'apple_mac_app_store_provisioning_profile',
    join(runnerTemp, 'mobile-deployment/mac-app-store.provisionprofile')
  );
  emitEnv('APPLE_MAC_INSTALLER_CERTIFICATE_P12_PATH', installerPath);
  emitEnv('APPLE_MAC_INSTALLER_CERTIFICATE_PASSWORD', password);
  emitEnv('APPLE_MAC_APPSTORE_PROVISIONING_PROFILE_PATH', profilePath);
  emitEnv('MAC_APP_STORE_READY', 'true');
}

await main();
