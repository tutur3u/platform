import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { assertNewestIosBuild, iosBuilds } from './build-test-notes.mjs';
import { internalHasBuild, uploadInternal } from './play-beta.mjs';
import { internalTestFlightCanAssign } from './testflight-groups.mjs';
import {
  assignBetaGroup,
  connectApple,
  listAppleResources,
  testFlightReady,
} from './verify-store.mjs';

const packageId = 'com.tuturuuu.app.mobile.dev';

export function requireDispatch(env, mainHead) {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.MOBILE_RN_INTERNAL_ENABLED, 'true');
  assert.equal(env.MOBILE_BUILD_NUMBER, env.GITHUB_RUN_NUMBER);
  assert.match(env.SOURCE_SHA ?? '', /^[0-9a-f]{40}$/);
  assert.equal(env.GITHUB_SHA, env.SOURCE_SHA);
  assert.equal(mainHead, env.SOURCE_SHA, 'Main advanced before delivery');
  assert.match(env.MOBILE_BUILD_NUMBER ?? '', /^[1-9]\d{0,8}$/);
  assert.match(env.MOBILE_PLATFORM ?? '', /^(android|ios)$/);
}

export async function requireGroup(apple, appId, groupId) {
  assert.match(groupId ?? '', /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  const groups = await listAppleResources(
    apple,
    `/v1/apps/${appId}/betaGroups?limit=200`
  );
  assert(
    groups.every(
      (group) => typeof group.attributes?.isInternalGroup === 'boolean'
    ),
    'Unknown group type'
  );
  const internal = groups.filter(
    (group) => group.attributes?.isInternalGroup === true
  );
  const selected = internal.find((group) => group.id === groupId);
  assert(selected, 'Expected one configured internal TestFlight group');
  assert.equal(
    selected.attributes.hasAccessToAllBuilds,
    false,
    'TestFlight must wait for explicit assignment'
  );
  assert(
    !internal.some(
      (group) =>
        group.id !== groupId && group.attributes.hasAccessToAllBuilds !== false
    ),
    'Another group could receive every upload'
  );
  const testers = await apple(`/v1/betaGroups/${groupId}/betaTesters?limit=1`);
  assert.equal(
    testers.data?.length,
    1,
    'No internal tester in the selected group'
  );
  return selected;
}

async function findBuild(apple, appId, number) {
  const query = new URLSearchParams({
    ...iosBuilds(appId),
    'filter[version]': number,
    include: 'buildBetaDetail,preReleaseVersion',
    limit: '2',
  });
  const page = await apple(`/v1/builds?${query}`);
  assert(
    Array.isArray(page.data) && page.data.length <= 1,
    'Ambiguous TestFlight build'
  );
  const build = page.data[0];
  if (!build) return null;
  assert.equal(build.attributes?.version, number);
  assert.equal(build.attributes.buildAudienceType, 'INTERNAL_ONLY');
  assert.equal(build.attributes.expired, false);
  assert(!['FAILED', 'INVALID'].includes(build.attributes.processingState));
  const linked = (type, relation) =>
    page.included?.find(
      (item) =>
        item.type === type &&
        item.id === build.relationships?.[relation]?.data?.id
    );
  const version = linked('preReleaseVersions', 'preReleaseVersion');
  assert.match(process.env.MOBILE_BUILD_NAME ?? '', /^\d+\.\d+\.\d+$/);
  assert.equal(version?.attributes?.version, process.env.MOBILE_BUILD_NAME);
  return { build, detail: linked('buildBetaDetails', 'buildBetaDetail') };
}

export async function publishIos({
  apple,
  appId,
  groupId,
  number,
  upload,
  recheck,
  pause = delay,
  resume = false,
}) {
  await requireGroup(apple, appId, groupId);
  await assertNewestIosBuild(apple, appId, number, true);
  // With resume, a rerun continues with the build an earlier attempt uploaded.
  // Only callers whose number belongs to one commit may do that.
  const uploaded = Boolean(await findBuild(apple, appId, number));
  assert(resume || !uploaded, 'Use a fresh TestFlight build number');
  recheck();
  if (!uploaded) await upload();
  let assigned = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (attempt) await pause(30000);
    const result = await findBuild(apple, appId, number);
    if (!result) continue;
    const { build, detail } = result;
    const ready = testFlightReady(build, detail);
    if (!ready && !internalTestFlightCanAssign(build, detail)) continue;
    const group = await requireGroup(apple, appId, groupId);
    await assertNewestIosBuild(apple, appId, number, true);
    const membership = await apple(`/v1/builds/${build.id}?include=betaGroups`);
    const attached = membership.data?.relationships?.betaGroups?.data;
    assert(Array.isArray(attached), 'Missing TestFlight group membership');
    assert(
      attached.every((item) => item.id === groupId),
      'Unexpected recipient group'
    );
    if (attached.length && ready)
      return uploaded ? 'already-present' : 'uploaded';
    if (!assigned && !attached.length) {
      recheck();
      await assignBetaGroup(apple, build.id, group);
      assigned = true;
    }
  }
  throw new Error('Internal TestFlight availability could not be verified');
}

export async function publishAndroid({
  number,
  file,
  notes,
  recheck,
  present = internalHasBuild,
  upload = uploadInternal,
  id = packageId,
  resume = false,
}) {
  const uploaded = await present(number, id);
  if (resume && uploaded === true) return 'already-present';
  assert.equal(uploaded, false, 'Use a fresh Play build number');
  recheck();
  await upload(number, file, notes, id, recheck);
  assert.equal(
    await present(number, id),
    true,
    'Play did not confirm the internal release'
  );
  return 'uploaded';
}

export function uploadIpa(file, env = process.env) {
  execFileSync(
    'xcrun',
    [
      'altool',
      '--upload-app',
      '--type',
      'ios',
      '--file',
      file,
      '--apiKey',
      env.APP_STORE_CONNECT_API_KEY_ID,
      '--apiIssuer',
      env.APP_STORE_CONNECT_ISSUER_ID,
    ],
    { stdio: 'ignore', timeout: 600000 }
  );
}

async function main() {
  const env = process.env;
  const recheck = () => {
    const head = execFileSync(
      'gh',
      [
        'api',
        'repos/tutur3u/platform/git/ref/heads/main',
        '--jq',
        '.object.sha',
      ],
      {
        encoding: 'utf8',
        timeout: 30000,
        env: { PATH: env.PATH, HOME: env.HOME, GH_TOKEN: env.GH_TOKEN },
      }
    ).trim();
    requireDispatch(env, head);
  };
  recheck();
  const number = env.MOBILE_BUILD_NUMBER;
  const file = process.argv[2];
  if (env.MOBILE_PLATFORM === 'android') {
    await publishAndroid({
      number,
      file,
      recheck,
      notes: env.MOBILE_NOTES_DIR,
    });
  } else {
    const { apple, appId } = await connectApple(packageId);
    await publishIos({
      apple,
      appId,
      number,
      recheck,
      groupId: env.MOBILE_RN_INTERNAL_GROUP_ID,
      upload: () => uploadIpa(file),
    });
  }
  console.log(
    `Verified ${env.MOBILE_PLATFORM} internal build ${number} for ${packageId}.`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
