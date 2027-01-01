import type { ExpoConfig } from 'expo/config';
import identity from './distribution/identity.json';
import { googleScheme } from './distribution/provider-sign-in.js';
import { version as packageVersion } from './package.json';

type Flavor = keyof typeof identity.flavors;

// `development` installs next to the public app. `production` is the store entry
// that apps/mobile also uses, so it is built only for the stores' internal tracks.
const flavor = (process.env.APP_VARIANT || 'development') as Flavor;
if (!Object.hasOwn(identity.flavors, flavor)) {
  throw new Error(
    `APP_VARIANT must be one of: ${Object.keys(identity.flavors).join(', ')}.`
  );
}
const { suffix, displayName } = identity.flavors[flavor];
const applicationId = `${identity.baseId}${suffix}`;
// Only the store app signs in. The test app shows sample data.
const google =
  flavor === 'production' ? identity.flavors.production.googleClientIds : null;

// Both stores refuse a number they have seen, so release builds pass their own.
const buildNumber = process.env.MOBILE_BUILD_NUMBER || '1';
if (!/^[1-9]\d{0,8}$/.test(buildNumber)) {
  throw new Error('MOBILE_BUILD_NUMBER must be a whole number from 1.');
}

// The release ledger gives store builds their version, which continues the
// numbering of the app they update. The test app keeps the package version.
const version =
  flavor === 'production'
    ? (process.env.MOBILE_BUILD_NAME ?? '')
    : packageVersion;
if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)) {
  throw new Error('MOBILE_BUILD_NAME must be major.minor.patch.');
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
    ...(google && {
      usesAppleSignIn: true,
      scheme: googleScheme(google.ios),
    }),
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
      // Declared by a dependency of expo-secure-store for a lock on stored
      // values that this app does not use.
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
    ],
  },
  plugins: [
    [
      'expo-localization',
      { supportedLocales: { ios: ['en', 'vi'], android: ['en', 'vi'] } },
    ],
    [
      'expo-secure-store',
      { faceIDPermission: false, configureAndroidBackup: false },
    ],
    'expo-status-bar',
    './plugins/with-unsigned-release.js',
    './plugins/with-ios-scene.js',
    './plugins/with-covered-recents.js',
    './plugins/with-uncached-requests.js',
    './plugins/with-requests-sent-once.js',
    './plugins/with-no-backup.js',
  ],
  // Public client values only. distribution/check-embedded-config.js compares
  // them with the reviewed values before a store build is signed.
  extra: {
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    supabasePublishableKey:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
    apiBaseUrl: process.env.API_BASE_URL ?? '',
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? '',
    turnstileBaseUrl: process.env.TURNSTILE_BASE_URL ?? '',
    // The app has its own defaults for these.
    ...(process.env.TASKS_BASE_URL && {
      tasksBaseUrl: process.env.TASKS_BASE_URL,
    }),
    ...(process.env.FINANCE_BASE_URL && {
      financeBaseUrl: process.env.FINANCE_BASE_URL,
    }),
    ...(process.env.CALENDAR_BASE_URL && {
      calendarBaseUrl: process.env.CALENDAR_BASE_URL,
    }),
    ...(google && {
      googleIosClientId: google.ios,
      googleWebClientId: google.web,
    }),
  },
};

export default config;
