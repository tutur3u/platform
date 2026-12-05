const SCRIPT = 'scripts/check-native-dialogs.js';
const BASELINE = 'scripts/check-native-dialogs/baseline.json';
const INPUTS = [
  BASELINE,
  'scripts/check-native-dialogs/scope.js',
  'scripts/check-changed/committed-tree.js',
  'scripts/ci/mail-node-scopes.mjs',
];
const SOURCE =
  /^(?:apps|packages)\/[^/]+\/(?:src|app|pages)\/.+\.[cm]?[jt]sx?$/;
const EXCLUDED =
  /(?:\.(?:test|spec|stories)|[.-]mock)\.[cm]?[jt]sx?$|\.d\.ts$|(?:^|\/)(?:__tests__|__mocks__|e2e)\//;
const PAUSED = /^apps\/(?:backend|tanstack-web)\//;

function isScannedFile(file) {
  return SOURCE.test(file) && !EXCLUDED.test(file) && !PAUSED.test(file);
}

module.exports = { BASELINE, INPUTS, SCRIPT, isScannedFile };
