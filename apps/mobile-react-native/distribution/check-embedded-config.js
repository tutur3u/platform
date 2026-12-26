const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { version } = require('../package.json');

function checkConfig(config, number) {
  const id = 'com.tuturuuu.app.mobile.dev';
  assert.match(number, /^[1-9]\d{0,8}$/);
  assert.equal(config.android?.package, id);
  assert.equal(config.ios?.bundleIdentifier, id);
  assert.equal(config.scheme, id);
  assert.equal(config.name, '[DEV] Tuturuuu');
  assert.equal(config.version, version);
  assert.equal(config.android?.versionCode, Number(number));
  assert.equal(config.ios?.buildNumber, number);
}

if (require.main === module) {
  checkConfig(
    JSON.parse(readFileSync(process.argv[2], 'utf8')),
    process.argv[3]
  );
}
module.exports = { checkConfig };
