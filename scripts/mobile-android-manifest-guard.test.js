const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  MICROPHONE_PERMISSION,
  assertNoMicrophoneForegroundService,
  findMergedManifests,
  findMicrophoneForegroundService,
} = require('./mobile-android-manifest-guard.js');

const ANDROID_APP = path.resolve(__dirname, '../apps/mobile/android/app/src');

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function kotlinSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return kotlinSources(entryPath);
    return entry.name.endsWith('.kt') ? [entryPath] : [];
  });
}

test('the app manifest declares no microphone foreground service', () => {
  for (const flavor of fs.readdirSync(ANDROID_APP)) {
    const manifest = path.join(ANDROID_APP, flavor, 'AndroidManifest.xml');
    if (!fs.existsSync(manifest)) continue;
    assert.deepEqual(
      findMicrophoneForegroundService(fs.readFileSync(manifest, 'utf8')),
      [],
      manifest
    );
  }
  const main = fs.readFileSync(
    path.join(ANDROID_APP, 'main/AndroidManifest.xml'),
    'utf8'
  );
  assert.match(
    main,
    /\.live\.LiveScreenCaptureService"[^>]*android:foregroundServiceType="mediaProjection"/u
  );
});

test('native services never start with the microphone foreground type', () => {
  const offenders = kotlinSources(ANDROID_APP).filter((file) =>
    fs.readFileSync(file, 'utf8').includes('FOREGROUND_SERVICE_TYPE_MICROPHONE')
  );
  assert.deepEqual(offenders, []);
});

test('findMicrophoneForegroundService reports the permission and service type', () => {
  assert.deepEqual(
    findMicrophoneForegroundService(
      `<uses-permission android:name="${MICROPHONE_PERMISSION}" />
       <service android:foregroundServiceType="mediaProjection|microphone" />`
    ),
    [
      `declares ${MICROPHONE_PERMISSION}`,
      'declares foregroundServiceType="mediaProjection|microphone"',
    ]
  );
  assert.deepEqual(
    findMicrophoneForegroundService(
      '<service android:foregroundServiceType="mediaProjection" />'
    ),
    []
  );
});

test('assertNoMicrophoneForegroundService checks merged manifests and the bundle', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'android-manifests-'));
  const merged = path.join(
    root,
    'merged_manifest/productionRelease/processProductionReleaseMainManifest/AndroidManifest.xml'
  );
  write(merged, '<service android:foregroundServiceType="mediaProjection" />');
  write(
    path.join(root, 'merged_manifest/developmentDebug/AndroidManifest.xml'),
    `<uses-permission android:name="${MICROPHONE_PERMISSION}" />`
  );

  assert.deepEqual(findMergedManifests(root, 'productionRelease'), [merged]);
  assert.deepEqual(
    assertNoMicrophoneForegroundService({
      intermediatesDir: root,
      variant: 'productionRelease',
      aabPath: 'app.aab',
      readBundleManifest: () => '\u0000android.permission.CAMERA\u0000',
    }),
    [merged]
  );
  assert.throws(
    () =>
      assertNoMicrophoneForegroundService({
        intermediatesDir: root,
        variant: 'productionRelease',
        aabPath: 'app.aab',
        readBundleManifest: () => `\u0000${MICROPHONE_PERMISSION}\u0000`,
      }),
    /app\.aab declares android\.permission\.FOREGROUND_SERVICE_MICROPHONE/u
  );

  write(merged, '<service android:foregroundServiceType="microphone" />');
  assert.throws(
    () =>
      assertNoMicrophoneForegroundService({
        intermediatesDir: root,
        variant: 'productionRelease',
      }),
    /foregroundServiceType="microphone"/u
  );
  assert.throws(
    () =>
      assertNoMicrophoneForegroundService({
        intermediatesDir: path.join(root, 'missing'),
        variant: 'productionRelease',
      }),
    /cannot run/u
  );
});
