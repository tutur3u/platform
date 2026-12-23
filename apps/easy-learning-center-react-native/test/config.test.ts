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
    ['development', '.dev', '[DEV] EASY Learning Center RN'],
    ['staging', '.stg', '[STG] EASY Learning Center RN'],
    ['production', '', 'EASY Learning Center RN'],
  ])('%s has its own ID and name', (variant, suffix, name) => {
    const config = load(variant);
    const id = `com.tuturuuu.partner.easylearningcenter.rn${suffix}`;
    expect(config?.name).toBe(name);
    expect(config?.ios?.bundleIdentifier).toBe(id);
    expect(config?.android?.package).toBe(id);
    expect(config?.android?.allowBackup).toBe(false);
  });

  test('an unknown variant fails', () => {
    expect(() => load('prod')).toThrow('APP_VARIANT');
  });
});

describe('Android release signing', () => {
  const { applyReleaseSigning } =
    require('../plugins/with-easy-release-signing') as {
      applyReleaseSigning: (gradle: string) => string;
    };

  test('replaces the debug key and fails closed', () => {
    // The template `expo prebuild` uses, so an SDK upgrade is checked too.
    const template = execFileSync(
      'tar',
      [
        '-xOzf',
        require.resolve('expo/template.tgz'),
        'package/android/app/build.gradle',
      ],
      { encoding: 'utf8' }
    );
    const gradle = applyReleaseSigning(template);
    const buildTypes = gradle.slice(gradle.indexOf('buildTypes {'));
    expect(buildTypes.match(/signingConfigs\.debug/g)).toHaveLength(1);
    expect(gradle).toContain('throw new GradleException');
  });

  test('stops if the template changes', () => {
    expect(() => applyReleaseSigning('android {}')).toThrow('no longer');
  });
});
