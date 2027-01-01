#!/usr/bin/env node
// Compares the configuration inside a built app with the reviewed identity.
//
//   check-embedded-config.js <app.config> <flavor> <build number>
//   check-embedded-config.js --environment <flavor>
//
// The build takes its public values from repository variables. Comparing with
// those would prove nothing, so identity.json holds the reviewed values.
// A production build also needs MOBILE_BUILD_NAME, the version it must carry.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const identity = require('./identity.json');
const { version: packageVersion } = require('../package.json');

const VARIABLES = {
  supabaseUrl: 'NEXT_PUBLIC_SUPABASE_URL',
  supabasePublishableKey: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  apiBaseUrl: 'API_BASE_URL',
  turnstileSiteKey: 'TURNSTILE_SITE_KEY',
  turnstileBaseUrl: 'TURNSTILE_BASE_URL',
};

// The app has a default for these, so a build may leave them out.
const OPTIONAL_VARIABLES = {
  tasksBaseUrl: 'TASKS_BASE_URL',
  financeBaseUrl: 'FINANCE_BASE_URL',
  calendarBaseUrl: 'CALENDAR_BASE_URL',
};

function spec(flavor) {
  assert(Object.hasOwn(identity.flavors, flavor), 'Unknown flavor');
  return identity.flavors[flavor];
}

/** The version a build of this flavor must show in both stores. */
function expectedVersion(flavor, env = process.env) {
  if (flavor !== 'production') return packageVersion;
  assert.match(
    env.MOBILE_BUILD_NAME ?? '',
    /^\d{1,5}\.\d{1,5}\.\d{1,5}$/,
    'MOBILE_BUILD_NAME must be major.minor.patch'
  );
  return env.MOBILE_BUILD_NAME;
}

function checkPublicConfig(values, flavor) {
  const reviewed = spec(flavor).publicConfig;
  // A store build without reviewed servers must not pass as "nothing differs".
  if (flavor === 'production') assert(reviewed, 'No reviewed servers');
  for (const name of Object.keys(VARIABLES)) {
    if (flavor === 'production')
      assert.equal(
        values?.[name],
        reviewed[name],
        `${name} is not the reviewed value`
      );
    // The test app opens sample data without any server.
    else
      assert(
        ['', spec('production').publicConfig[name]].includes(
          values?.[name] ?? ''
        ),
        `${name} is not the reviewed value`
      );
  }
  for (const name of Object.keys(OPTIONAL_VARIABLES))
    assert(
      ['', spec('production').optionalPublicConfig[name]].includes(
        values?.[name] ?? ''
      ),
      `${name} is not the reviewed value`
    );
}

/** Stops a build with wrong servers before it compiles for half an hour. */
function checkEnvironment(flavor, env = process.env) {
  expectedVersion(flavor, env);
  checkPublicConfig(
    Object.fromEntries(
      Object.entries({ ...VARIABLES, ...OPTIONAL_VARIABLES }).map(
        ([name, key]) => [name, env[key]]
      )
    ),
    flavor
  );
}

/** The app takes these from identity.json, so no variable can replace them. */
function checkGoogleClientIds(values, flavor) {
  const reviewed = spec(flavor).googleClientIds;
  if (flavor === 'production')
    assert(reviewed, 'No reviewed Google client IDs');
  for (const [name, key] of [
    ['googleIosClientId', 'ios'],
    ['googleWebClientId', 'web'],
  ])
    // The test app has no sign-in.
    assert.equal(
      values?.[name],
      reviewed?.[key],
      `${name} is not the reviewed value`
    );
}

function checkConfig(config, { flavor, number, version }) {
  const { suffix, displayName } = spec(flavor);
  const id = identity.baseId + suffix;
  assert.match(number, /^[1-9]\d{0,8}$/);
  assert.equal(config.android?.package, id);
  assert.equal(config.ios?.bundleIdentifier, id);
  assert.equal(config.scheme, id);
  assert.equal(config.name, displayName);
  assert.equal(config.version, version);
  assert.equal(config.android?.versionCode, Number(number));
  assert.equal(config.ios?.buildNumber, number);
  checkPublicConfig(config.extra, flavor);
  checkGoogleClientIds(config.extra, flavor);
}

if (require.main === module) {
  const [file, flavor, number] = process.argv.slice(2);
  if (file === '--environment') checkEnvironment(flavor);
  else
    checkConfig(JSON.parse(readFileSync(file, 'utf8')), {
      flavor,
      number,
      version: expectedVersion(flavor),
    });
}
module.exports = { checkConfig, checkEnvironment, expectedVersion };
