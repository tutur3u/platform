// Expo's scene delegate creates the window and forwards links and lifecycle
// events. Leave the factory on the app delegate, but never start a second root.
// iOS keeps a picture of the app for the app switcher when it enters the
// background. The cover is above every page and dialog in the window by then.
const sceneDelegate = `
@objc(TuturuuuSceneDelegate)
final class TuturuuuSceneDelegate: ExpoAppSceneDelegate {
  private var cover: UIView?

  override func sceneDidEnterBackground(_ scene: UIScene) {
    if cover == nil, let window = self.window {
      let view = UIView(frame: window.bounds)
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      view.backgroundColor = .systemBackground
      window.addSubview(view)
      cover = view
    }
    super.sceneDidEnterBackground(scene)
  }

  override func sceneWillEnterForeground(_ scene: UIScene) {
    cover?.removeFromSuperview()
    cover = nil
    super.sceneWillEnterForeground(scene)
  }
}
`;

function useScene(source) {
  const declaration = 'class AppDelegate: ExpoAppDelegate {';
  const startup =
    /#if os\(iOS\) \|\| os\(tvOS\)\s+window = UIWindow\(frame: UIScreen\.main\.bounds\)\s+factory\.startReactNative\(\s+withModuleName: "main",\s+in: window,\s+launchOptions: launchOptions\)\s+#endif/;
  if (
    !source.includes(declaration) ||
    !source.includes('reactNativeFactory = factory') ||
    !startup.test(source)
  ) {
    throw new Error(
      'Review the Expo app delegate before changing scene startup'
    );
  }
  const result = source
    .replace(
      declaration,
      'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {'
    )
    .replace(startup, '');
  if (result.includes('startReactNative(') || result.includes('UIWindow(')) {
    throw new Error('Unexpected second window or React Native startup');
  }
  return result + sceneDelegate;
}

module.exports = (config) => {
  const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');
  config = withAppDelegate(config, (mod) => {
    if (mod.modResults.language !== 'swift')
      throw new Error('Expected Swift app delegate');
    mod.modResults.contents = useScene(mod.modResults.contents);
    return mod;
  });
  return withInfoPlist(config, (mod) => {
    if (mod.modResults.UIApplicationSceneManifest)
      throw new Error('Review the existing scene manifest');
    mod.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: 'TuturuuuSceneDelegate',
          },
        ],
      },
    };
    return mod;
  });
};
module.exports.useScene = useScene;
