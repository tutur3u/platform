import type { ExpoConfig } from 'expo/config';
import identity from '../distribution/identity.json';

const google = identity.flavors.production.googleClientIds;

const variables = [
  'APP_VARIANT',
  'MOBILE_BUILD_NUMBER',
  'MOBILE_BUILD_NAME',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'API_BASE_URL',
  'TURNSTILE_SITE_KEY',
  'TURNSTILE_BASE_URL',
  'TASKS_BASE_URL',
  'FINANCE_BASE_URL',
  'CALENDAR_BASE_URL',
] as const;

function load(env: Partial<Record<(typeof variables)[number], string>>) {
  for (const name of variables) delete process.env[name];
  Object.assign(process.env, env);
  let config: ExpoConfig | undefined;
  jest.isolateModules(() => {
    config = require('../app.config').default;
  });
  return config as ExpoConfig;
}

afterEach(() => {
  for (const name of variables) delete process.env[name];
});

test('builds the test app next to the public one', () => {
  const config = load({});
  expect(config.ios?.bundleIdentifier).toBe('com.tuturuuu.app.mobile.dev');
  expect(config.android?.package).toBe('com.tuturuuu.app.mobile.dev');
  expect(config.scheme).toBe('com.tuturuuu.app.mobile.dev');
});

test('builds the store app with the version and servers it is given', () => {
  const config = load({
    APP_VARIANT: 'production',
    MOBILE_BUILD_NAME: '0.27.64',
    NEXT_PUBLIC_SUPABASE_URL: 'https://project.example',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'publishable',
    API_BASE_URL: 'https://api.example',
    TURNSTILE_SITE_KEY: 'site',
    TURNSTILE_BASE_URL: 'https://turnstile.example',
  });
  expect(config.name).toBe('Tuturuuu');
  expect(config.version).toBe('0.27.64');
  expect(config.ios?.bundleIdentifier).toBe('com.tuturuuu.app.mobile');
  expect(config.android?.package).toBe('com.tuturuuu.app.mobile');
  expect(config.extra).toEqual({
    supabaseUrl: 'https://project.example',
    supabasePublishableKey: 'publishable',
    apiBaseUrl: 'https://api.example',
    turnstileSiteKey: 'site',
    turnstileBaseUrl: 'https://turnstile.example',
    googleIosClientId: google.ios,
    googleWebClientId: google.web,
  });
});

test('only the store app gets Google and Apple sign-in', () => {
  const store = load({ APP_VARIANT: 'production', MOBILE_BUILD_NAME: '1.0.0' });
  expect(store.ios).toMatchObject({
    usesAppleSignIn: true,
    scheme: 'com.googleusercontent.apps.' + google.ios.split('.')[0],
  });
  // Android's Google sign-in returns inside the app.
  expect(store.scheme).toBe('com.tuturuuu.app.mobile');
  expect(store.android).not.toHaveProperty('scheme');

  const sample = load({});
  expect(sample.ios).not.toHaveProperty('usesAppleSignIn');
  expect(sample.ios).not.toHaveProperty('scheme');
  expect(JSON.stringify(sample)).not.toContain('googleusercontent');
});

test.each([
  ['TASKS_BASE_URL', 'tasksBaseUrl'],
  ['FINANCE_BASE_URL', 'financeBaseUrl'],
  ['CALENDAR_BASE_URL', 'calendarBaseUrl'],
])('embeds the optional %s only when it is given', (variable, name) => {
  expect(load({}).extra).not.toHaveProperty(name);
  expect(load({ [variable]: 'https://app.example' }).extra).toMatchObject({
    [name]: 'https://app.example',
  });
});

test.each([undefined, '', '0.27', 'v0.27.64'])(
  'refuses the store version %s',
  (version) => {
    expect(() =>
      load({
        APP_VARIANT: 'production',
        ...(version !== undefined && { MOBILE_BUILD_NAME: version }),
      })
    ).toThrow('MOBILE_BUILD_NAME');
  }
);

test.each(['staging', 'toString'])('refuses %s', (variant) => {
  expect(() => load({ APP_VARIANT: variant })).toThrow('APP_VARIANT');
});

test('uses the given build number in both stores', () => {
  const config = load({ MOBILE_BUILD_NUMBER: '42' });
  expect(config.ios?.buildNumber).toBe('42');
  expect(config.android?.versionCode).toBe(42);
});

test.each(['0', '-1', '1.5', '1234567890'])('refuses build %s', (number) => {
  expect(() => load({ MOBILE_BUILD_NUMBER: number })).toThrow(
    'MOBILE_BUILD_NUMBER'
  );
});
