#!/usr/bin/env node
// Compares the configuration inside a built app with what was meant to be
// built. Offline and read only.
//
//   check-embedded-config.js <app.config> <staging|production> <build number>
//
// Expects the build's public values in the same environment variables that
// app.config.ts reads. Prints the ID and the servers the app will talk to.
const { readFileSync } = require('node:fs');
const identity = require('./identity.json');
const { version } = require('../package.json');

const servers = {
  supabaseUrl: 'NEXT_PUBLIC_SUPABASE_URL',
  apiBaseUrl: 'API_BASE_URL',
  turnstileBaseUrl: 'TURNSTILE_BASE_URL',
};
const keys = {
  supabasePublishableKey: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  turnstileSiteKey: 'TURNSTILE_SITE_KEY',
};

/** Lists every difference; an empty list means the build is as intended. */
function embeddedConfigProblems(config, { flavor, buildNumber, env }) {
  const spec = identity.flavors[flavor];
  if (!spec || flavor === 'development') return [`no store flavor: ${flavor}`];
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
  for (const [key, name] of Object.entries({ ...servers, ...keys })) {
    if (!env[name]) problems.push(`${name} is not set for this check`);
    else if (config.extra?.[key] !== env[name]) {
      problems.push(`${name} in the app differs from this check`);
    }
  }
  for (const [key, name] of Object.entries(servers)) {
    if (!/^https:\/\//.test(config.extra?.[key] ?? '')) {
      problems.push(`${name} in the app is not HTTPS`);
    }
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
    env: process.env,
  });
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`ID: ${identity.baseId}${identity.flavors[flavor].suffix}`);
  for (const key of Object.keys(servers)) {
    console.log(`${key}: ${config.extra[key]}`);
  }
}
