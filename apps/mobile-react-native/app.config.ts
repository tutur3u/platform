import type { ExpoConfig } from 'expo/config';
import identity from './distribution/identity.json';
import { version } from './package.json';

type Flavor = keyof typeof identity.flavors;

// Only the test app has an identity here. The public id belongs to the app in
// apps/mobile until this one can replace it without losing what is stored.
const flavor = (process.env.APP_VARIANT || 'development') as Flavor;
if (!Object.hasOwn(identity.flavors, flavor)) {
  throw new Error(
    `APP_VARIANT must be one of: ${Object.keys(identity.flavors).join(', ')}.`
  );
}
const { suffix, displayName } = identity.flavors[flavor];
const applicationId = `${identity.baseId}${suffix}`;

// Both stores refuse a number they have seen, so release builds pass their own.
const buildNumber = process.env.MOBILE_BUILD_NUMBER || '1';
if (!/^[1-9]\d{0,8}$/.test(buildNumber)) {
  throw new Error('MOBILE_BUILD_NUMBER must be a whole number from 1.');
}

const config: ExpoConfig = {
  name: displayName,
  slug: 'tuturuuu-mobile',
  // Sign-in callbacks return to <application id>://login-callback.
  scheme: applicationId,
  version,
  icon: './assets/icon.png',
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: applicationId,
    buildNumber,
    supportsTablet: true,
    infoPlist: { CFBundleAllowMixedLocalizations: true },
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: applicationId,
    versionCode: Number(buildNumber),
    allowBackup: false,
    // Template defaults the app never uses. The debug manifest keeps its own
    // overlay permission for the development error screen.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.VIBRATE',
    ],
  },
  plugins: [
    [
      'expo-localization',
      { supportedLocales: { ios: ['en', 'vi'], android: ['en', 'vi'] } },
    ],
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-status-bar',
    './plugins/with-unsigned-release.js',
  ],
};

export default config;
