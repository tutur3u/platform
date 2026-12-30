// The parts of the reviewed identity that Google and Apple sign-in need. Shared
// by app.config.ts and the checks of the built app.
const SUFFIX = '.apps.googleusercontent.com';

/** Google returns to the iPhone app through its client ID, reversed. */
function googleScheme(clientId) {
  if (!/^\d+-[a-z0-9]+$/.test(clientId.replace(SUFFIX, '')))
    throw new Error('Not a Google client ID');
  return `com.googleusercontent.apps.${clientId.slice(0, -SUFFIX.length)}`;
}

/** The rights a flavor claims in addition to those every signed app has. */
function claimedRights(flavor) {
  return flavor === 'production'
    ? { 'com.apple.developer.applesignin': ['Default'] }
    : {};
}

module.exports = { claimedRights, googleScheme };
