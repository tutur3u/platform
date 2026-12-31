import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import config from '../app.config';
const { compileModsAsync } = require('expo/config-plugins');
const withRequestsSentOnce = require('../plugins/with-requests-sent-once');

const { sendRequestsOnce } = withRequestsSentOnce;
const expo = dirname(require.resolve('expo/package.json'));
const application =
  'android/app/src/main/java/com/helloworld/MainApplication.kt';

/** Runs `use` on the Android project of the installed Expo version. */
async function inProject(use: (root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'requests-sent-once-'));
  try {
    execFileSync('tar', [
      '-xzf',
      join(expo, 'template.tgz'),
      '-C',
      root,
      '--strip-components=1',
      'package/android',
    ]);
    await use(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('prebuild changes the Android project', () =>
  inProject(async (root) => {
    const before = readFileSync(join(root, application), 'utf8');
    await compileModsAsync(
      withRequestsSentOnce({
        name: 'Synthetic',
        slug: 'synthetic',
        android: { package: 'com.helloworld' },
      }),
      { projectRoot: root, platforms: ['android'] }
    );
    const after = readFileSync(join(root, application), 'utf8');
    expect(after).toBe(sendRequestsOnce(before));
    expect(after).toContain('override fun isOneShot() = true');
    // Several clients must not share one cache folder.
    expect(after).toContain('.createClientBuilder(this, 0)');
    // The factory has to be there before React Native makes its client.
    const factory = after.indexOf('.setOkHttpClientFactory(');
    expect(factory).toBeGreaterThan(after.indexOf('super.onCreate()'));
    expect(factory).toBeLessThan(after.indexOf('loadReactNative(this)'));
    // Every import stands between the package and the first class.
    expect(after.lastIndexOf('\nimport ')).toBeLessThan(
      after.indexOf('class MainApplication')
    );
    expect(() => sendRequestsOnce(after)).toThrow('Review MainApplication');
    expect(() =>
      sendRequestsOnce(before.replace('super.onCreate()', 'other()'))
    ).toThrow('Review MainApplication');
  }));

test('the app uses it, and its requests take their client from there', () => {
  expect(config.plugins).toContain('./plugins/with-requests-sent-once.js');
  const module = readFileSync(
    join(expo, 'android/src/main/java/expo/modules/fetch/ExpoFetchModule.kt'),
    'utf8'
  );
  expect(module).toContain('OkHttpClientProvider.createClient(reactContext)');
  const provider = readFileSync(
    join(
      dirname(require.resolve('react-native/package.json')),
      'ReactAndroid/src/main/java/com/facebook/react/modules/network/OkHttpClientProvider.kt'
    ),
    'utf8'
  );
  expect(
    provider.match(/factory\?\.createNewNetworkModuleClient\(\)/g)
  ).toHaveLength(2);
});
