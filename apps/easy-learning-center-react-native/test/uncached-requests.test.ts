import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import config from '../app.config';
const { useScene } = require('../plugins/with-ios-scene');
const { useUncachedRequests } = require('../plugins/with-uncached-requests');

const expo = dirname(require.resolve('expo/package.json'));
/** The app delegate of the installed Expo version. */
const template = execFileSync(
  'tar',
  [
    '-xzOf',
    join(expo, 'template.tgz'),
    'package/ios/HelloWorld/AppDelegate.swift',
  ],
  { encoding: 'utf8' }
);

test.each([
  ['before', (source: string) => useScene(useUncachedRequests(source))],
  ['after', (source: string) => useUncachedRequests(useScene(source))],
])('iOS requests have no cache or cookies, set %s the scene', (_n, apply) => {
  const result = apply(template);
  expect(result).toContain('configuration.urlCache = nil');
  expect(result).toContain('configuration.httpCookieStorage = nil');
  expect(
    result.indexOf('setCustomURLSessionConfigurationProvider')
  ).toBeLessThan(result.indexOf('ExpoReactNativeFactory(delegate'));
});

test('a changed app delegate stops the build', () => {
  expect(() =>
    useUncachedRequests(template.replaceAll('ReactNativeDelegate()', 'Other()'))
  ).toThrow('Review the Expo app delegate');
  expect(() => useUncachedRequests(useUncachedRequests(template))).toThrow();
});

test('prebuild applies it, and Expo still reads it', () => {
  expect(config.plugins).toContain('./plugins/with-uncached-requests.js');
  const module = readFileSync(
    join(expo, 'ios/Fetch/ExpoFetchModule.swift'),
    'utf8'
  );
  expect(module).toContain('urlSessionConfigurationProvider()');
});
