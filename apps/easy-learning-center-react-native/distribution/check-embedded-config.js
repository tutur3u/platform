#!/usr/bin/env node
// Compares the configuration inside a built app with the reviewed values in
// identity.json. Offline and read only.
//
//   check-embedded-config.js <app.config> <staging|production> <build number>
//
// The build takes its public values from repository variables. Comparing with
// those would prove nothing: whoever changes a variable changes both sides.
// Prints the ID and the servers the app will talk to.
const { readFileSync } = require('node:fs');
const identity = require('./identity.json');
const { version } = require('../package.json');

const servers = ['supabaseUrl', 'apiBaseUrl', 'turnstileBaseUrl'];
const values = [...servers, 'supabasePublishableKey', 'turnstileSiteKey'];

/** Lists every difference; an empty list means the build is as intended. */
function embeddedConfigProblems(config, { flavor, buildNumber }) {
  const spec = identity.flavors[flavor];
  if (!spec || flavor === 'development') return [`no store flavor: ${flavor}`];
  if (!spec.publicConfig) return [`no reviewed servers for ${flavor}`];
  const id = identity.baseId + spec.suffix;
  const problems = [];
  const same = (name, actual, expected) => {
    if (actual !== expected) {
      problems.push(`${name} is ${actual}, expected ${expected}`);
    }
  };
  same('name', config.name, spec.displayName);
  same('version', config.version, version);
  same('iOS ID', config.ios?.bundleIdentifier, id);
  same('Android ID', config.android?.package, id);
  same('iOS build number', config.ios?.buildNumber, buildNumber);
  same('Android build number', config.android?.versionCode, +buildNumber);
  for (const name of values) {
    // A value nobody reviewed must not pass by being absent on both sides.
    if (!spec.publicConfig[name]) problems.push(`${name} was not reviewed`);
    else same(name, config.extra?.[name], spec.publicConfig[name]);
  }
  return problems;
}

module.exports = { embeddedConfigProblems };

if (require.main === module) {
  const [file, flavor, buildNumber] = process.argv.slice(2);
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const problems = embeddedConfigProblems(config, {
    flavor,
    buildNumber,
  });
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`ID: ${identity.baseId}${identity.flavors[flavor].suffix}`);
  for (const key of servers) {
    console.log(`${key}: ${config.extra[key]}`);
  }
}
