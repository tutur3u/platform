import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const { useScene } = require('../plugins/with-ios-scene');

const legacy = `class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?
  func launch() {
    reactNativeFactory = factory
#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif
  }
}`;

test('the scene alone creates the window and starts the main React root', () => {
  const result = useScene(legacy);
  expect(result).toContain('ExpoAppDelegate, ExpoReactNativeFactoryProvider');
  expect(result).toContain('reactNativeFactory = factory');
  expect(result).toContain('@objc(TuturuuuSceneDelegate)');
  expect(result).toContain('class TuturuuuSceneDelegate: ExpoAppSceneDelegate');
  expect(result).not.toMatch(/startReactNative\(|UIWindow\(/);
  expect(() => useScene(legacy.replace('main', 'other'))).toThrow();
  expect(() => useScene(legacy + 'UIWindow()')).toThrow();
});

test('the window is covered before iOS keeps a picture of it', () => {
  const [, hidden, shown] = useScene(legacy).split('override func ');
  expect(hidden).toMatch(
    /^sceneDidEnterBackground[^]+window\.addSubview\(view\)[^]+super\.sceneDidEnterBackground/
  );
  expect(shown).toMatch(
    /^sceneWillEnterForeground[^]+cover\?\.removeFromSuperview\(\)[^]+super\.sceneWillEnterForeground/
  );
});

test('prebuild installs the scene, and compiling and signing check it', () => {
  const read = (name: string) =>
    readFileSync(join(__dirname, '..', name), 'utf8');
  expect(read('app.config.ts')).toContain('./plugins/with-ios-scene.js');
  // Every signed file passes verify-ipa.sh before a job can upload it.
  for (const script of ['build-ios.sh', 'verify-ipa.sh']) {
    expect(read('distribution/' + script)).toContain('check-ios-scene.sh');
  }
  expect(read('distribution/build-ios.sh')).toContain('verify-ipa.sh');
});
