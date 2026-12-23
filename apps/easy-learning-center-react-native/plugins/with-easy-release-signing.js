const { withAppBuildGradle } = require('expo/config-plugins');

const DEBUG_SIGNED_RELEASE =
  /(release\s*\{(?:(?!signingConfig)[^}])*?)signingConfig signingConfigs\.debug/;

const SIGNING = `
// Release signing comes only from the protected CI environment. There is no
// properties-file or debug-key fallback: a release task without a complete,
// readable upload keystore fails before anything is packaged.
def easySigningEnv = [
    "EASY_ANDROID_KEYSTORE_PATH",
    "EASY_ANDROID_KEYSTORE_PASSWORD",
    "EASY_ANDROID_KEY_ALIAS",
    "EASY_ANDROID_KEY_PASSWORD",
].collectEntries { [(it): System.getenv(it)?.trim() ?: null] }
def easyKeystore = easySigningEnv["EASY_ANDROID_KEYSTORE_PATH"]?.with { file(it) }
def easySigningReady =
    easySigningEnv.values().every { it != null } && easyKeystore?.isFile()

if (easySigningReady) {
    android.signingConfigs {
        easyRelease {
            storeFile easyKeystore
            storePassword easySigningEnv["EASY_ANDROID_KEYSTORE_PASSWORD"]
            keyAlias easySigningEnv["EASY_ANDROID_KEY_ALIAS"]
            keyPassword easySigningEnv["EASY_ANDROID_KEY_PASSWORD"]
        }
    }
    android.buildTypes.release.signingConfig android.signingConfigs.easyRelease
}

gradle.taskGraph.whenReady { graph ->
    def releaseTasks = graph.allTasks.findAll {
        it.project == project &&
            it.name ==~ /^(package|bundle|sign|assemble)\\w*Release(Bundle)?$/
    }
    if (releaseTasks && !easySigningReady) {
        def missing = easySigningEnv.findAll { it.value == null }.keySet()
        throw new GradleException(
            "EASY release signing is not configured (" +
                (missing ? missing.join(", ") : "keystore file not found") +
                "). Release builds are only signed in the protected CI " +
                "environment; use a debug build locally."
        )
    }
}
`;

/** Replaces the template's debug-signed release build. Exported for tests. */
function applyReleaseSigning(gradle) {
  if (!DEBUG_SIGNED_RELEASE.test(gradle)) {
    throw new Error(
      'The Expo template no longer debug-signs release builds where expected. ' +
        'Review plugins/with-easy-release-signing.js before building.'
    );
  }
  return `${gradle.replace(DEBUG_SIGNED_RELEASE, '$1signingConfig null')}\n${SIGNING}`;
}

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
    return mod;
  });
module.exports.applyReleaseSigning = applyReleaseSigning;
