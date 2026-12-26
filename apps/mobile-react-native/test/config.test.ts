import type { ExpoConfig } from 'expo/config';

const variables = ['APP_VARIANT', 'MOBILE_BUILD_NUMBER'] as const;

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

test.each(['production', 'staging', 'toString'])('refuses %s', (variant) => {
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
