import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash, sign } from 'node:crypto';
import assert from 'node:assert/strict';
export function nextBuild(versions) {
  // Build 1 was reserved by the original manual workflow.
  let max = 1;
  for (const version of versions) {
    assert.match(version, /^[1-9][0-9]{0,8}$/u);
    max = Math.max(max, Number(version));
  }
  assert.ok(max < 999999999);
  return String(max + 1);
}

// Apple may paginate or reorder testers. Every ID, including the group, is
// bound to the reviewed audience. Preserve the original one-person digest.
export function audienceBinding(groupId, members) {
  assert.ok(
    Array.isArray(members) && members.length > 0 && members.length <= 4
  );
  const ids = members.map((member) => member.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of [groupId, ...ids]) {
    assert.ok(typeof id === 'string' && /^[A-Za-z0-9-]+$/u.test(id));
  }
  return createHash('sha256')
    .update([groupId, ...ids.sort()].join(':'))
    .digest('hex');
}

async function inspect() {
  const kid = process.env.EASY_ASC_KEY_ID;
  assert.match(kid ?? '', /^[A-Z0-9]{10}$/u);
  assert.equal(process.env.EASY_APPLE_TEAM_ID, '8H6TTBD6T8');
  const enc = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data =
    enc({ alg: 'ES256', kid, typ: 'JWT' }) +
    '.' +
    enc({
      iss: process.env.EASY_ASC_ISSUER_ID,
      iat: now - 10,
      exp: now + 180,
      aud: 'appstoreconnect-v1',
    });
  const signature = sign('sha256', Buffer.from(data), {
    key: process.env.EASY_ASC_PRIVATE_KEY || readFileSync(0),
    dsaEncoding: 'ieee-p1363',
  });
  const authorization =
    'Bearer ' + data + '.' + signature.toString('base64url');
  async function read(path) {
    let url = new URL(path, 'https://api.appstoreconnect.apple.com/v1/');
    const rows = [];
    for (let n = 0; n < 100; n++) {
      assert.equal(url.origin, 'https://api.appstoreconnect.apple.com');
      assert.equal(url.pathname, '/v1/' + path.split('?')[0]);
      const response = await fetch(url, {
        headers: { Authorization: authorization },
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      assert.ok(
        response.ok,
        'Cannot confirm the EASY App Store Connect record'
      );
      const page = await response.json();
      if (!Array.isArray(page.data)) return page.data;
      rows.push(...page.data);
      if (!page.links?.next) return rows;
      url = new URL(page.links.next);
    }
    throw new Error('Too many App Store Connect pages');
  }
  const app = await read('apps/6849739906?fields[apps]=bundleId');
  assert.equal(app.type, 'apps');
  assert.equal(app.id, '6849739906');
  assert.equal(
    app.attributes.bundleId,
    'com.tuturuuu.partner.easylearningcenter'
  );
  const groups = await read(
    'apps/6849739906/betaGroups?fields[betaGroups]=name,isInternalGroup,hasAccessToAllBuilds'
  );
  assert.equal(groups.length, 1);
  const [group] = groups;
  assert.equal(group.attributes.name, 'EASY Internal');
  assert.equal(group.attributes.isInternalGroup, true);
  assert.equal(group.attributes.hasAccessToAllBuilds, true);
  const members = await read(
    'betaGroups/' +
      encodeURIComponent(group.id) +
      '/betaTesters?fields[betaTesters]=email'
  );
  const binding = audienceBinding(group.id, members);
  assert.ok(
    binding === process.env.EASY_ASC_GROUP_BINDING,
    'Unexpected internal tester or group'
  );
  const builds = await read(
    'builds?filter[app]=6849739906&fields[builds]=version&limit=200'
  );
  assert.ok(Array.isArray(builds));
  return nextBuild(builds.map((build) => build.attributes.version));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const next = await inspect();
  if (process.argv[2] === '--next') console.log('build_number=' + next);
  else
    assert.equal(
      process.argv[2],
      next,
      'Build is not the next unused EASY number'
    );
}
