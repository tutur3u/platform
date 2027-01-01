#!/usr/bin/env node
// Compares the configuration inside a built app with the reviewed values in
// identity.json. Offline and read only.
//
//   check-embedded-config.js <app.config> <staging|production> <build number> \
//     <sample|staff|connected: expected app> <JavaScript bundle>
//
// A sample app must carry no server address or key, in either file. A connected
// app must carry nothing of the sample family. The staff app has both and says
// so in its configuration.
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
const kinds = ['sample', 'staff', 'connected'];
// The sample's entry and the account of its made-up parent.
const sampleText = ['EASY_OFFLINE_FAMILY_V1', 'parent@example.test'];

/** Where an app's JavaScript differs from what its kind may and must hold. */
function bundleProblems(bundle, kind) {
  if (kind === 'sample')
    return [...sampleDataProblems(bundle, true), ...serverProblems(bundle)];
  const problems = sampleDataProblems(bundle, kind === 'staff');
  if (!bundle.includes(SIGN_IN_PATH)) {
    problems.push(`the ${kind} app's code has no sign-in`);
  }
  return problems;
}

function sampleDataProblems(bundle, wanted) {
  return sampleText
    .filter((text) => bundle.includes(text) !== wanted)
    .map((text) => `the code ${wanted ? 'lacks' : 'contains'} ${text}`);
}

function serverProblems(bundle) {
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
function embeddedConfigProblems(config, { flavor, buildNumber, kind }) {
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
  same('staff sample', config.extra?.staffSample ?? false, kind === 'staff');
  if (kind === 'sample') return [...problems, ...sampleConfigProblems(config)];
  for (const name of values) {
    // A value nobody reviewed must not pass by being absent on both sides.
    if (!spec.publicConfig[name]) problems.push(`${name} was not reviewed`);
    else same(name, config.extra?.[name], spec.publicConfig[name]);
  }
  return problems;
}

module.exports = { embeddedConfigProblems, bundleProblems };

if (require.main === module) {
  const [file, flavor, buildNumber, kind, bundle] = process.argv.slice(2);
  if (!kinds.includes(kind) || !bundle) {
    throw new Error(`Name the expected app (${kinds.join(', ')}) and its code`);
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const problems = embeddedConfigProblems(config, {
    flavor,
    buildNumber,
    kind,
  });
  problems.push(...bundleProblems(readFileSync(bundle), kind));
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`ID: ${identity.baseId}${identity.flavors[flavor].suffix}`);
  if (kind === 'staff') console.log('Staff app with the sample family');
  if (kind === 'sample') console.log('Sample app without servers');
  else
    for (const key of servers) {
      console.log(`${key}: ${config.extra[key]}`);
    }
}
