import type { ExpoConfig } from 'expo/config';
import identity from './distribution/identity.json';
import { version } from './package.json';

type Flavor = keyof typeof identity.flavors;

const flavor = (process.env.APP_VARIANT || 'development') as Flavor;
if (!Object.hasOwn(identity.flavors, flavor)) {
  throw new Error(
    `APP_VARIANT must be one of: ${Object.keys(identity.flavors).join(', ')}.`
  );
}
const { suffix, displayName } = identity.flavors[flavor];
const applicationId = `${identity.baseId}${suffix}`;

// Both stores refuse a number they have seen, so release builds pass their own.
const buildNumber = process.env.EASY_BUILD_NUMBER || '1';
if (!/^[1-9]\d{0,8}$/.test(buildNumber)) {
  throw new Error('EASY_BUILD_NUMBER must be a whole number from 1.');
}

const config: ExpoConfig = {
  name: displayName,
  slug: 'easy-learning-center-react-native',
  scheme: `easy-learning-center-${flavor}`,
  version,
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
    './plugins/with-easy-release-signing.js',
    './plugins/with-hidden-recents.js',
  ],
  // Public client values only. Release builds refuse sign-in while any is
  // missing or is not HTTPS; see src/config/env.ts.
  extra: {
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    supabasePublishableKey:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
    apiBaseUrl: process.env.API_BASE_URL ?? '',
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? '',
    turnstileBaseUrl: process.env.TURNSTILE_BASE_URL ?? '',
  },
};

export default config;
