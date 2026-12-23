import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { version } from '../package.json';

const { embeddedConfigProblems } =
  require('../distribution/check-embedded-config') as {
    embeddedConfigProblems: (
      config: unknown,
      expected: {
        flavor: string;
        buildNumber: string;
        env: Record<string, string>;
      }
    ) => string[];
  };

const env = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic',
  API_BASE_URL: 'https://platform.example.test',
  TURNSTILE_SITE_KEY: 'synthetic-site-key',
  TURNSTILE_BASE_URL: 'https://check.example.test',
};
const expected = { flavor: 'production', buildNumber: '7', env };
const built = {
  name: 'EASY Learning Center',
  version,
  ios: {
    bundleIdentifier: 'com.tuturuuu.partner.easylearningcenter',
    buildNumber: '7',
  },
  android: {
    package: 'com.tuturuuu.partner.easylearningcenter',
    versionCode: 7,
  },
  extra: {
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    supabasePublishableKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    apiBaseUrl: env.API_BASE_URL,
    turnstileSiteKey: env.TURNSTILE_SITE_KEY,
    turnstileBaseUrl: env.TURNSTILE_BASE_URL,
  },
};

describe('configuration inside a built app', () => {
  test('passes when it is what was meant to be built', () => {
    expect(embeddedConfigProblems(built, expected)).toEqual([]);
  });

  test.each([
    [
      'one wrong letter in the ID',
      {
        ios: {
          ...built.ios,
          bundleIdentifier: 'com.tuturuuu.partner.easylearningcentre',
        },
      },
      'iOS ID',
    ],
    [
      'another server',
      { extra: { ...built.extra, apiBaseUrl: 'https://other.example.test' } },
      'API_BASE_URL',
    ],
    [
      'another build number',
      { android: { ...built.android, versionCode: 6 } },
      'Android build number',
    ],
  ])('reports %s', (_, change, problem) => {
    expect(embeddedConfigProblems({ ...built, ...change }, expected)).toEqual([
      expect.stringContaining(problem),
    ]);
  });

  test('refuses plain HTTP and a missing expected value', () => {
    const apiBaseUrl = 'http://platform.example.test';
    expect(
      embeddedConfigProblems(
        { ...built, extra: { ...built.extra, apiBaseUrl } },
        { ...expected, env: { ...env, API_BASE_URL: apiBaseUrl } }
      )
    ).toEqual(['API_BASE_URL in the app is not HTTPS']);
    expect(
      embeddedConfigProblems(built, {
        ...expected,
        env: { ...env, API_BASE_URL: '' },
      })
    ).toEqual(['API_BASE_URL is not set for this check']);
  });
});

describe('iPhone build script', () => {
  // No tool that could build is on this PATH, whatever the script decides.
  const run = (args: string[], more: Record<string, string> = {}) =>
    spawnSync(
      'bash',
      [join(__dirname, '../distribution/build-ios.sh'), ...args],
      {
        encoding: 'utf8',
        env: {
          ...env,
          NODE_ENV: 'test',
          PATH: '/usr/bin:/bin',
          EASY_BUILD_DIR: '/nonexistent/easy',
          ...more,
        },
      }
    );

  test.each([
    'APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH',
    'MOBILE_DEPLOYMENT_CI_TOKEN',
  ])('never compiles next to %s', (name) => {
    const result = run(['archive', 'production', '7'], { [name]: 'x' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`do not compile next to ${name}`);
  });

  test('signs only on a GitHub-hosted runner', () => {
    const result = run(['sign', 'production', '7'], {
      RUNNER_ENVIRONMENT: 'self-hosted',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('GitHub-hosted');
  });

  test.each([
    [['archive', 'development', '7'], 'unknown store flavor'],
    [['archive', 'production', '07'], 'whole number'],
    [['upload', 'production', '7'], 'unknown step'],
  ])('refuses %j', (args, message) => {
    const result = run(args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  });
});
