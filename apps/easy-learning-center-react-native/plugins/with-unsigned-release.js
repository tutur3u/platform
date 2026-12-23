const { withAppBuildGradle } = require('expo/config-plugins');

const DEBUG_SIGNED_RELEASE =
  /(release\s*\{(?:(?!signingConfig)[^}])*?)signingConfig signingConfigs\.debug/;

/**
 * Leaves release builds unsigned; the Expo template signs them with the public
 * debug key. distribution/build-android.sh signs the finished bundle in a job
 * where no package's build code runs. Exported for tests.
 */
function leaveReleaseUnsigned(gradle) {
  if (!DEBUG_SIGNED_RELEASE.test(gradle)) {
    throw new Error(
      'The Expo template no longer debug-signs release builds where expected. ' +
        'Review plugins/with-unsigned-release.js before building.'
    );
  }
  return gradle.replace(DEBUG_SIGNED_RELEASE, '$1signingConfig null');
}

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = leaveReleaseUnsigned(mod.modResults.contents);
    return mod;
  });
module.exports.leaveReleaseUnsigned = leaveReleaseUnsigned;
