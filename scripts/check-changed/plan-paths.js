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

module.exports = { isPausedPath, workspaceOf, MOBILE_PREFIX };
