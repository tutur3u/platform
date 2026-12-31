// Account answers are never cached. iOS requests use a session without cache or
// cookies, in memory or on disk.
const anchor = '    let delegate = ReactNativeDelegate()\n';
const setup = `    ExpoFetchCustomExtension.setCustomURLSessionConfigurationProvider {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.urlCache = nil
      configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
      configuration.httpCookieStorage = nil
      configuration.httpShouldSetCookies = false
      configuration.httpCookieAcceptPolicy = .never
      return configuration
    }
`;

function useUncachedRequests(source) {
  if (
    source.split(anchor).length !== 2 ||
    !/^(?:internal )?import Expo$/m.test(source) ||
    source.includes('setCustomURLSessionConfigurationProvider')
  ) {
    throw new Error('Review the Expo app delegate before changing requests');
  }
  // Expo reads the configuration once, at the first request.
  return source.replace(anchor, setup + anchor);
}

module.exports = (config) =>
  require('expo/config-plugins').withAppDelegate(config, (mod) => {
    mod.modResults.contents = useUncachedRequests(mod.modResults.contents);
    return mod;
  });
module.exports.useUncachedRequests = useUncachedRequests;
