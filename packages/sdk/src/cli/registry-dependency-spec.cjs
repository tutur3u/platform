/** @param {unknown} value */
function isRegistryDependencySpec(value) {
  if (typeof value !== 'string') return false;
  const spec = value.trim();
  // npm treats archive suffixes as local files before parsing semver or tags.
  if (!spec || /\.(?:tgz|tar\.gz|tar)$/i.test(spec)) return false;
  // Keep this lazy: release gates import this module through
  // scripts/ci/prepare-npm-package-manifest.js without installing dependencies.
  const { validRange } = require('semver');
  return validRange(spec) !== null || /^[a-z0-9_-][a-z0-9._-]*$/i.test(spec);
}

module.exports = { isRegistryDependencySpec };
