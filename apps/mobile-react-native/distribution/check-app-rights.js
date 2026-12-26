const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const id = 'com.tuturuuu.app.mobile.dev';
// The app id and the scheme expo-dev-client derives from the app slug.
const schemes = [id, 'exp+tuturuuu-mobile'];

/** Accepts exactly the rights the preview needs; anything else stops the upload. */
function checkEntitlements(entitlements, team) {
  assert.match(team, /^[A-Z0-9]{10}$/);
  const { 'keychain-access-groups': groups, ...rights } = entitlements;
  assert.deepEqual(rights, {
    'application-identifier': `${team}.${id}`,
    'com.apple.developer.team-identifier': team,
    'get-task-allow': false,
    'beta-reports-active': true,
  });
  // A store profile allows every group of the team, including the public app's.
  if (Object.hasOwn(entitlements, 'keychain-access-groups'))
    assert.deepEqual(groups, [`${team}.${id}`]);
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

function checkSchemes(found) {
  assert(found.includes(id), 'The preview scheme is missing');
  const extra = found.filter((scheme) => !schemes.includes(scheme));
  assert.deepEqual(extra, [], 'Unexpected URL scheme');
}

if (require.main === module) {
  const [platform, ...args] = process.argv.slice(2);
  const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
  if (platform === 'ios') {
    const [entitlements, urlTypes, team, app] = args;
    checkEntitlements(json(entitlements), team);
    checkSchemes(json(urlTypes).flatMap((type) => type.CFBundleURLSchemes));
    checkNoNestedApps(app);
  } else {
    assert.equal(platform, 'android');
    checkSchemes(readFileSync(args[0], 'utf8').split(/\s+/).filter(Boolean));
  }
}
module.exports = { checkEntitlements, checkNoNestedApps, checkSchemes };
