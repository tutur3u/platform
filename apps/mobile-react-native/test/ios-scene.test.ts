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

test('prebuild installs the scene and every delivery boundary checks it', () => {
  const read = (name: string) =>
    readFileSync(join(__dirname, '..', name), 'utf8');
  expect(read('app.config.ts')).toContain('./plugins/with-ios-scene.js');
  for (const script of [
    'build-ios.sh',
    'verify-ipa.sh',
    'upload-internal.sh',
  ]) {
    expect(read('distribution/' + script)).toContain('check-ios-scene.sh');
  }
});
