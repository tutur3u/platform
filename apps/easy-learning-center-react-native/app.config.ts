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

// The sample app shows one made-up family and calls no server, so it carries no
// address or key of one.
const sample = process.env.EASY_SAMPLE === 'true';

// The staff app is the connected app that can also show the made-up family. The
// store checks refuse it wherever a build for parents is expected.
const staffSample = process.env.EASY_STAFF_SAMPLE === 'true';
if (sample && staffSample) {
  throw new Error('Set only one of EASY_SAMPLE and EASY_STAFF_SAMPLE.');
}

// Alerts need the center's own Firebase project and an Apple push key, so a
// build has them only when both are ready. The Firebase file identifies the
// project and holds no secret, but it stays out of the repository.
const push = !sample && process.env.EASY_PUSH === 'true';
const googleServicesFile = process.env.EASY_GOOGLE_SERVICES_FILE;
if (push && !googleServicesFile) {
  throw new Error('EASY_PUSH needs EASY_GOOGLE_SERVICES_FILE.');
}

/** Why the app asks, in the phone's language. */
const reasons = {
  en: {
    NSCameraUsageDescription:
      'Take photos and videos of your child’s homework to hand in.',
    NSMicrophoneUsageDescription:
      'Record your child’s voice for homework you hand in.',
    NSPhotoLibraryUsageDescription:
      'Choose photos and videos of your child’s homework to hand in.',
  },
  vi: {
    NSCameraUsageDescription:
      'Chụp ảnh và quay video bài tập về nhà của con để nộp cho giáo viên.',
    NSMicrophoneUsageDescription:
      'Ghi âm giọng của con cho bài tập về nhà cần nộp.',
    NSPhotoLibraryUsageDescription:
      'Chọn ảnh và video bài tập về nhà của con để nộp cho giáo viên.',
  },
};

const config: ExpoConfig = {
  name: displayName,
  icon: './assets/icon.png',
  locales: { en: { ios: reasons.en }, vi: { ios: reasons.vi } },
  slug: 'easy-learning-center-react-native',
  scheme: `easy-learning-center-${flavor}`,
  version,
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: applicationId,
    buildNumber,
    supportsTablet: true,
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
        },
      ],
    },
    infoPlist: { CFBundleAllowMixedLocalizations: true },
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: applicationId,
    versionCode: Number(buildNumber),
    ...(push && { googleServicesFile }),
    allowBackup: false,
    // Template defaults the app never uses. The debug manifest keeps its own
    // overlay permission for the development error screen.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.VIBRATE',
      // Only for alerts an app schedules itself.
      'android.permission.RECEIVE_BOOT_COMPLETED',
      ...(push ? [] : ['android.permission.POST_NOTIFICATIONS']),
    ],
  },
  plugins: [
    [
      'expo-localization',
      { supportedLocales: { ios: ['en', 'vi'], android: ['en', 'vi'] } },
    ],
    ['expo-secure-store', { faceIDPermission: false }],
    // Asked only when a parent takes a photo or records homework. Choosing from
    // the library needs no permission; iOS still wants its reason in the app.
    [
      'expo-image-picker',
      {
        photosPermission: reasons.en.NSPhotoLibraryUsageDescription,
        cameraPermission: reasons.en.NSCameraUsageDescription,
        microphonePermission: reasons.en.NSMicrophoneUsageDescription,
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission: reasons.en.NSMicrophoneUsageDescription,
        enableBackgroundPlayback: false,
      },
    ],
    'expo-status-bar',
    ...(push
      ? ([['expo-notifications', { mode: 'production' }]] satisfies [
          string,
          object,
        ][])
      : ['./plugins/with-no-push-entitlement.js']),
    './plugins/with-unsigned-release.js',
    './plugins/with-hidden-recents.js',
    './plugins/with-ios-scene.js',
    './plugins/with-uncached-requests.js',
    './plugins/with-requests-sent-once.js',
  ],
  // Public client values only. Release builds refuse sign-in while any is
  // missing or is not HTTPS; see src/config/env.ts.
  extra: sample
    ? {}
    : {
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        supabasePublishableKey:
          process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
        apiBaseUrl: process.env.API_BASE_URL ?? '',
        turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? '',
        turnstileBaseUrl: process.env.TURNSTILE_BASE_URL ?? '',
        pushEnabled: push,
        ...(staffSample && { staffSample }),
      },
};

export default config;
