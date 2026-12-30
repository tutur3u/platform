const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const identity = require('./identity.json');

function appId(flavor) {
  assert(Object.hasOwn(identity.flavors, flavor), 'Unknown flavor');
  return identity.baseId + identity.flavors[flavor].suffix;
}

/** Accepts exactly the rights the app needs; anything else stops the upload. */
function checkEntitlements(entitlements, team, flavor) {
  const id = appId(flavor);
  assert.match(team, /^[A-Z0-9]{10}$/);
  const { 'keychain-access-groups': groups, ...rights } = entitlements;
  assert.deepEqual(rights, {
    'application-identifier': `${team}.${id}`,
    'com.apple.developer.team-identifier': team,
    'get-task-allow': false,
    'beta-reports-active': true,
  });
  // A store profile allows every group of the team, including other apps'.
  if (Object.hasOwn(entitlements, 'keychain-access-groups'))
    assert.deepEqual(groups, [`${team}.${id}`]);
}

/** Every signed right must be one the provisioning profile grants. */
function checkGranted(entitlements, profile) {
  const allows = (granted, wanted) =>
    typeof granted === 'string' &&
    typeof wanted === 'string' &&
    granted.endsWith('*')
      ? wanted.startsWith(granted.slice(0, -1))
      : granted === wanted;
  for (const [name, value] of Object.entries(entitlements)) {
    assert(Object.hasOwn(profile, name), `The profile does not grant ${name}`);
    const granted = [profile[name]].flat();
    for (const wanted of [value].flat())
      assert(
        granted.some((item) => allows(item, wanted)),
        `The profile does not grant this value of ${name}`
      );
  }
}

/** Only the app itself may be a program; extensions carry rights of their own. */
function checkNoNestedApps(app) {
  for (const entry of readdirSync(app, {
    recursive: true,
    withFileTypes: true,
  })) {
    assert.doesNotMatch(
      entry.name,
      /^(?:PlugIns|Extensions|Watch|AppClips|XPCServices)$|\.(?:app|appex|xpc)$/i,
      `Unexpected nested program: ${join(entry.parentPath, entry.name)}`
    );
  }
}

function checkSchemes(found, flavor) {
  const id = appId(flavor);
  // The app id and the scheme expo-dev-client derives from the app slug.
  const schemes = [id, 'exp+tuturuuu-mobile'];
  assert(found.includes(id), 'The app scheme is missing');
  const extra = found.filter((scheme) => !schemes.includes(scheme));
  assert.deepEqual(extra, [], 'Unexpected URL scheme');
}

if (require.main === module) {
  const [platform, flavor, ...args] = process.argv.slice(2);
  const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
  if (platform === 'ios') {
    const [entitlements, granted, urlTypes, team, app] = args;
    checkEntitlements(json(entitlements), team, flavor);
    checkGranted(json(entitlements), json(granted));
    checkSchemes(
      json(urlTypes).flatMap((type) => type.CFBundleURLSchemes),
      flavor
    );
    checkNoNestedApps(app);
  } else {
    assert.equal(platform, 'android');
    checkSchemes(
      readFileSync(args[0], 'utf8').split(/\s+/).filter(Boolean),
      flavor
    );
  }
}
module.exports = {
  checkEntitlements,
  checkGranted,
  checkNoNestedApps,
  checkSchemes,
};
