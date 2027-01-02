import { execFileSync } from 'node:child_process';
import { missingForRelease, readEnv } from '../src/config/env';

const release = {
  supabaseUrl: 'https://db.example.test',
  supabasePublishableKey: 'synthetic',
  apiBaseUrl: 'https://platform.example.test',
  turnstileSiteKey: 'synthetic-site-key',
  turnstileBaseUrl: 'https://check.example.test',
};

describe('release configuration', () => {
  test('requires the security check over HTTPS', () => {
    expect(missingForRelease(readEnv(release, true))).toEqual([]);
    expect(
      missingForRelease(
        readEnv(
          {
            ...release,
            turnstileSiteKey: '',
            turnstileBaseUrl: 'http://check.example.test',
          },
          true
        )
      )
    ).toEqual(['TURNSTILE_SITE_KEY', 'TURNSTILE_BASE_URL']);
  });

  test('never falls back to local services', () => {
    expect(missingForRelease(readEnv(undefined, true))).toEqual([
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'TURNSTILE_SITE_KEY',
      'TURNSTILE_BASE_URL',
    ]);
    expect(readEnv(undefined, false).supabaseUrl).toBe('http://127.0.0.1:8001');
  });
});

describe('app identity', () => {
  const original = process.env.APP_VARIANT;
  afterEach(() => {
    if (original === undefined) delete process.env.APP_VARIANT;
    else process.env.APP_VARIANT = original;
  });

  const load = (variant: string) => {
    process.env.APP_VARIANT = variant;
    let config: typeof import('../app.config').default | undefined;
    jest.isolateModules(() => {
      config = require('../app.config').default;
    });
    return config;
  };

  test.each([
    ['development', '.dev', '[DEV] EASY Learning Center'],
    ['staging', '.stg', '[STG] EASY Learning Center'],
    ['production', '', 'EASY Learning Center'],
  ])('%s has its own ID and name', (variant, suffix, name) => {
    const config = load(variant);
    const id = `com.tuturuuu.partner.easylearningcenter${suffix}`;
    expect(config?.name).toBe(name);
    expect(config?.ios?.bundleIdentifier).toBe(id);
    expect(config?.android?.package).toBe(id);
    expect(config?.android?.allowBackup).toBe(false);
  });

  test('a release build sets its own build number', () => {
    process.env.EASY_BUILD_NUMBER = '42';
    try {
      const config = load('production');
      expect(config?.ios?.buildNumber).toBe('42');
      expect(config?.android?.versionCode).toBe(42);
      process.env.EASY_BUILD_NUMBER = '4.2';
      expect(() => load('production')).toThrow('EASY_BUILD_NUMBER');
    } finally {
      delete process.env.EASY_BUILD_NUMBER;
    }
  });

  test('alerts are built in only when asked for, with their Firebase file', () => {
    const has = (config: ReturnType<typeof load>, name: string) =>
      JSON.stringify(config?.plugins).includes(name);
    const plain = load('production');
    expect(has(plain, 'expo-notifications')).toBe(false);
    // Prebuild adds the iPhone push capability on its own.
    expect(has(plain, 'with-no-push-entitlement')).toBe(true);
    expect(plain?.extra?.pushEnabled).toBe(false);
    expect(plain?.android?.blockedPermissions).toContain(
      'android.permission.POST_NOTIFICATIONS'
    );
    process.env.EASY_PUSH = 'true';
    try {
      expect(() => load('production')).toThrow('EASY_GOOGLE_SERVICES_FILE');
      process.env.EASY_GOOGLE_SERVICES_FILE = './google-services.json';
      const config = load('production');
      expect(has(config, 'expo-notifications')).toBe(true);
      expect(has(config, 'with-no-push-entitlement')).toBe(false);
      expect(config?.extra?.pushEnabled).toBe(true);
      expect(config?.android?.googleServicesFile).toBe(
        './google-services.json'
      );
      expect(config?.android?.blockedPermissions).not.toContain(
        'android.permission.POST_NOTIFICATIONS'
      );
    } finally {
      delete process.env.EASY_PUSH;
      delete process.env.EASY_GOOGLE_SERVICES_FILE;
    }
  });

  test('asks for the camera and microphone in words, and nothing wider', () => {
    const config = load('production');
    const plugins = JSON.stringify(config?.plugins);
    expect(plugins).toContain('homework to hand in');
    expect(plugins).toContain('"enableBackgroundPlayback":false');
    const { en, vi } = (config?.locales ?? {}) as Record<
      string,
      { ios: Record<string, string> }
    >;
    expect(Object.keys(vi?.ios ?? {})).toEqual(Object.keys(en?.ios ?? {}));
    expect(vi?.ios.NSCameraUsageDescription).toMatch(/bài tập/);
    expect(config?.android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ])
    );
  });

  test('a sample build carries no server, key or alerts', () => {
    const variables = {
      NEXT_PUBLIC_SUPABASE_URL: release.supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: release.supabasePublishableKey,
      API_BASE_URL: release.apiBaseUrl,
      TURNSTILE_SITE_KEY: release.turnstileSiteKey,
      TURNSTILE_BASE_URL: release.turnstileBaseUrl,
      EASY_PUSH: 'true',
      EASY_GOOGLE_SERVICES_FILE: './google-services.json',
    };
    const before = { ...process.env };
    Object.assign(process.env, variables, { EASY_SAMPLE: 'false' });
    try {
      expect(load('production')?.extra).toMatchObject(release);
      process.env.EASY_SAMPLE = 'true';
      const config = load('production');
      expect(config?.extra).toEqual({});
      expect(config?.android?.googleServicesFile).toBeUndefined();
      expect(JSON.stringify(config)).not.toContain('example.test');
    } finally {
      for (const name of ['EASY_SAMPLE', ...Object.keys(variables)]) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
    }
  });

  test('a staff build says so and keeps its servers', () => {
    const before = process.env.EASY_STAFF_SAMPLE;
    try {
      delete process.env.EASY_STAFF_SAMPLE;
      expect(load('production')?.extra).not.toHaveProperty('staffSample');
      process.env.EASY_STAFF_SAMPLE = 'true';
      expect(load('production')?.extra).toMatchObject({
        staffSample: true,
        supabaseUrl: expect.any(String),
      });
      process.env.EASY_SAMPLE = 'true';
      expect(() => load('production')).toThrow('only one of');
    } finally {
      delete process.env.EASY_SAMPLE;
      if (before === undefined) delete process.env.EASY_STAFF_SAMPLE;
      else process.env.EASY_STAFF_SAMPLE = before;
    }
  });

  test('an unknown variant fails', () => {
    expect(() => load('prod')).toThrow('APP_VARIANT');
  });
});

/** From the template `expo prebuild` uses, so an SDK upgrade is checked too. */
const templateFile = (path: string) =>
  execFileSync(
    'tar',
    ['-xOzf', require.resolve('expo/template.tgz'), `package/${path}`],
    { encoding: 'utf8' }
  );

describe('Android recent apps', () => {
  const { hideFromRecents } = require('../plugins/with-hidden-recents') as {
    hideFromRecents: (activity: string) => string;
  };

  test('hides the screen on Android 13 and later only', () => {
    const activity = hideFromRecents(
      templateFile('android/app/src/main/java/com/helloworld/MainActivity.kt')
    );
    expect(activity).toMatch(
      /super\.onCreate\(null\)\n.*\n\s+if \(.*SDK_INT >= .*TIRAMISU\) \{\n\s+setRecentsScreenshotEnabled\(false\)\n\s+\}\n/
    );
    // Parents may still take their own screenshots.
    expect(activity).not.toContain('FLAG_SECURE');
  });

  test('stops if the template changes', () => {
    expect(() => hideFromRecents('class MainActivity')).toThrow('no longer');
  });

  test('is part of every build', () => {
    const config = require('../app.config').default as { plugins: unknown[] };
    expect(config.plugins).toContain('./plugins/with-hidden-recents.js');
  });
});

describe('Android release signing', () => {
  const { leaveReleaseUnsigned } =
    require('../plugins/with-unsigned-release') as {
      leaveReleaseUnsigned: (gradle: string) => string;
    };

  test('leaves a release build unsigned', () => {
    const gradle = leaveReleaseUnsigned(
      templateFile('android/app/build.gradle')
    );
    const buildTypes = gradle.slice(gradle.indexOf('buildTypes {'));
    expect(buildTypes.match(/signingConfigs\.debug/g)).toHaveLength(1);
    expect(buildTypes).toContain('signingConfig null');
  });

  test('stops if the template changes', () => {
    expect(() => leaveReleaseUnsigned('android {}')).toThrow('no longer');
  });
});
