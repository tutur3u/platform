const { PAUSED_APP_DIRECTORIES } = require('../paused-runtimes.js');

const MOBILE_PREFIX = 'apps/mobile/';

function isPausedPath(file) {
  const match = /^apps\/([^/]+)\//.exec(file);
  return Boolean(match && PAUSED_APP_DIRECTORIES.has(match[1]));
}

function workspaceOf(file) {
  const match = /^(apps|packages)\/([^/]+)\//.exec(file);
  return match ? `${match[1]}/${match[2]}` : null;
}

// Next.js apps set allowJs, and JSON imports are typed from their content.
function isTypeInput(file) {
  const workspace = workspaceOf(file);
  return Boolean(
    workspace &&
    workspace !== 'apps/mobile' &&
    !isPausedPath(file) &&
    /\.(?:[cm]?[jt]sx?|json)$/.test(file)
  );
}

// Root files that can change the types of every workspace. A patch can change a
// dependency's declarations without changing bun.lock. The root package.json
// alone cannot: dependency changes also change bun.lock.
function isSharedTypeInput(file) {
  return /^(?:tsconfig[^/]*\.json|bun\.lock|turbo\.json|patches\/.+)$/.test(
    file
  );
}

module.exports = {
  isPausedPath,
  isSharedTypeInput,
  isTypeInput,
  workspaceOf,
  MOBILE_PREFIX,
};
