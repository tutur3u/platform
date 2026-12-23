const { withMainActivity } = require('expo/config-plugins');

const ON_CREATE = /^([ \t]*)super\.onCreate\([^)\n]*\)[ \t]*;?[ \t]*$/m;

/**
 * Keeps the app's screen out of the recent apps list. Unlike FLAG_SECURE this
 * leaves the parent's own screenshots working. Exported for tests.
 */
function hideFromRecents(activity) {
  if (!ON_CREATE.test(activity)) {
    throw new Error(
      'The Expo template no longer creates MainActivity where expected. ' +
        'Review plugins/with-hidden-recents.js before building.'
    );
  }
  return activity.replace(
    ON_CREATE,
    (call, indent) => `${call}
${indent}// Added in Android 13. Earlier versions still show the last screen.
${indent}if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
${indent}  setRecentsScreenshotEnabled(false)
${indent}}`
  );
}

module.exports = (config) =>
  withMainActivity(config, (mod) => {
    mod.modResults.contents = hideFromRecents(mod.modResults.contents);
    return mod;
  });
module.exports.hideFromRecents = hideFromRecents;
