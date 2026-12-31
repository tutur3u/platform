#!/usr/bin/env node
// Compares the configuration inside a built app with the reviewed values in
// identity.json. Offline and read only.
//
//   check-embedded-config.js <app.config> <staging|production> <build number> \
//     [<true|false: sample expected> <JavaScript bundle>]
//
// A sample app must carry no server address or key, in either file.
//
// The build takes its public values from repository variables. Comparing with
// those would prove nothing: whoever changes a variable changes both sides.
// Prints the ID and the servers the app will talk to.
const { readFileSync } = require('node:fs');
const identity = require('./identity.json');
const { version } = require('../package.json');

const servers = ['supabaseUrl', 'apiBaseUrl', 'turnstileBaseUrl'];
const values = [...servers, 'supabasePublishableKey', 'turnstileSiteKey'];

// Links to public pages start with the platform's origin, which is no secret and
// opens in the browser. These appear only in code that calls a server.
const serverOnly = [
  'supabaseUrl',
  'supabasePublishableKey',
  'turnstileSiteKey',
];
const SIGN_IN_PATH = '/api/v1/auth/';

/** What a sample app's JavaScript holds of the servers; empty when nothing. */
function sampleBundleProblems(bundle) {
  const { publicConfig } = identity.flavors.production;
  const problems = serverOnly
    .filter((name) =>
      bundle.includes(publicConfig[name].replace(/^https:\/\//, ''))
    )
    .map((name) => `the sample app's code contains ${name}`);
  if (bundle.includes(SIGN_IN_PATH)) {
    problems.push("the sample app's code contains the sign-in");
  }
  return problems;
}

function sampleConfigProblems(config) {
  const text = JSON.stringify(config);
  const problems = values
    .filter(
      (name) =>
        config.extra?.[name] ||
        text.includes(identity.flavors.production.publicConfig[name])
    )
    .map((name) => `the sample app contains ${name}`);
  if (/https?:\/\//.test(JSON.stringify(config.extra ?? {}))) {
    problems.push('the sample app contains an address');
  }
  return problems;
}

/** Lists every difference; an empty list means the build is as intended. */
function embeddedConfigProblems(config, { flavor, buildNumber, sample }) {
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
  if (sample) return [...problems, ...sampleConfigProblems(config)];
  for (const name of values) {
    // A value nobody reviewed must not pass by being absent on both sides.
    if (!spec.publicConfig[name]) problems.push(`${name} was not reviewed`);
    else same(name, config.extra?.[name], spec.publicConfig[name]);
  }
  return problems;
}

module.exports = { embeddedConfigProblems, sampleBundleProblems };

if (require.main === module) {
  const [file, flavor, buildNumber, expected = 'false', bundle] =
    process.argv.slice(2);
  if (!['true', 'false'].includes(expected)) {
    throw new Error('sample must be true or false');
  }
  const sample = expected === 'true';
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const problems = embeddedConfigProblems(config, {
    flavor,
    buildNumber,
    sample,
  });
  if (sample) problems.push(...sampleBundleProblems(readFileSync(bundle)));
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`ID: ${identity.baseId}${identity.flavors[flavor].suffix}`);
  if (sample) console.log('Sample app without servers');
  else
    for (const key of servers) {
      console.log(`${key}: ${config.extra[key]}`);
    }
}
