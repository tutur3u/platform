#!/usr/bin/env node
import {
  internalTestFlightConfig,
  runInternalTestFlightGroupCheck,
  selectBetaGroups,
  verifyInternalTestFlightGroup,
  internalTestFlightCanAssign,
} from './testflight-groups.mjs';
export { selectBetaGroups } from './testflight-groups.mjs';
import { sign } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isTuturuuuReviewEmail } from '../../packages/utils/src/email/reviewer-domain.mjs';
import {
  BetaHistoryUnavailableError,
  ensureBuildWhatsNew,
  iosBuilds,
  assertNewestIosBuild,
  originalBuildHistory,
  uploadedBuildTestNotes,
} from './build-test-notes.mjs';

import {
  playDiagnosticPath,
  storeApiErrorDiagnostic,
} from './store-api-diagnostic.mjs';

export { storeApiErrorDiagnostic };

const APP_ID = 'com.tuturuuu.app.mobile';
const APPLE_ORIGIN = 'https://api.appstoreconnect.apple.com';
export const GOOGLE_ORIGIN = 'https://androidpublisher.googleapis.com';

export function jwt(header, claims, key) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode(header)}.${encode(claims)}`;
  const signature = sign('sha256', Buffer.from(input), {
    key,
    ...(header.alg === 'ES256' ? { dsaEncoding: 'ieee-p1363' } : {}),
  });
  return `${input}.${signature.toString('base64url')}`;
}

export async function json(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    // Store error payloads may contain account data. Keep diagnostics bounded.
    const { origin, pathname } = new URL(url);
    const play = origin === GOOGLE_ORIGIN;
    const diagnosticPath = play ? playDiagnosticPath(pathname) : pathname;
    const payload = await response.json().catch(() => null);
    const diagnostic = storeApiErrorDiagnostic(payload, { play });
    const error = new Error(
      `Store API request failed (${response.status}, ${diagnosticPath}${diagnostic ? `; ${diagnostic}` : ''})`
    );
    error.status = response.status;
    error.betaReviewQuotaReached = isBetaReviewSubmissionLimit(
      pathname,
      payload
    );
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

export function isBetaReviewSubmissionLimit(pathname, payload) {
  return (
    pathname === '/v1/betaAppReviewSubmissions' &&
    Array.isArray(payload?.errors) &&
    payload.errors.some(
      (error) => error?.code === 'ENTITY_UNPROCESSABLE.SUBMISSION_LIMIT_REACHED'
    )
  );
}

export function playReleaseReady(track, buildNumber) {
  return (
    track.track === 'internal' &&
    track.releases?.some(
      (release) =>
        release.status === 'completed' &&
        release.versionCodes?.includes(String(buildNumber))
    ) === true
  );
}

export function testFlightReady(build, betaDetail) {
  return (
    build?.attributes?.processingState === 'VALID' &&
    build.attributes.expired !== true &&
    betaDetail?.attributes?.internalBuildState === 'IN_BETA_TESTING'
  );
}

async function listAppleResources(apple, path) {
  const resources = [];
  let next = path;
  while (next) {
    const page = await apple(next);
    resources.push(...(page.data ?? []));
    const nextUrl = page.links?.next;
    if (nextUrl && new URL(nextUrl).origin !== APPLE_ORIGIN)
      throw new Error('Unexpected App Store Connect pagination origin');
    next = nextUrl ? new URL(nextUrl).pathname + new URL(nextUrl).search : null;
  }
  return resources;
}

async function assignedBetaGroupIds(apple, buildId) {
  const build = await apple(`/v1/builds/${buildId}?include=betaGroups`);
  const relationships = build.data?.relationships?.betaGroups?.data;
  if (!Array.isArray(relationships))
    throw new Error('App Store Connect omitted build beta group relationships');
  return new Set(relationships.map((group) => group.id));
}

// Logs name the group kind only; group ids and names stay out of CI output.
function betaGroupKind(group) {
  if (group.attributes?.isInternalGroup === true) return 'Internal';
  if (group.attributes?.isInternalGroup === false) return 'External';
  return 'Unclassified';
}

// App Store Connect attaches every processed build to an internal group that
// receives all builds, and refuses a manual add that races that attachment
// with 409 or 422. A refused add counts once a re-read shows the group
// attached; anything else fails with the group kind.
export async function assignBetaGroup(
  apple,
  buildId,
  group,
  { attempts = 6, sleep = () => delay(10_000) } = {}
) {
  const kind = betaGroupKind(group);
  try {
    await apple(`/v1/builds/${buildId}/relationships/betaGroups`, {
      method: 'POST',
      body: JSON.stringify({ data: [{ type: 'betaGroups', id: group.id }] }),
    });
    return;
  } catch (error) {
    const message = `TestFlight ${kind} group assignment failed: ${error.message}`;
    if (error.status !== 409 && error.status !== 422) throw new Error(message);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (attempt > 1) await sleep();
      const assigned = await assignedBetaGroupIds(apple, buildId);
      if (assigned.has(group.id)) {
        console.log(
          `TestFlight ${kind} group was already attached by App Store Connect.`
        );
        return;
      }
    }
    throw new Error(message);
  }
}

/**
 * Tells the workflow that this build's external review was deferred, so the
 * credential-free review queue knows a build is waiting for a retry.
 */
export function recordExternalReviewDeferred(env = process.env) {
  if (env.GITHUB_OUTPUT)
    appendFileSync(env.GITHUB_OUTPUT, 'external_review=deferred\n');
}

export async function distributeTestFlightBuild(apple, appId, buildId, config) {
  if (config.enabled === 'false') {
    console.log('Automatic TestFlight group distribution is disabled.');
    return [];
  }
  const groups = await listAppleResources(
    apple,
    `/v1/apps/${appId}/betaGroups?limit=200`
  );
  const selected = selectBetaGroups(
    groups,
    config.enabled,
    config.groups,
    config.externalGroups
  );
  if (selected.length === 0)
    throw new Error('No TestFlight beta groups are available for this app');
  const assignedIds = await assignedBetaGroupIds(apple, buildId);
  for (const group of selected) {
    if (assignedIds.has(group.id)) continue;
    await assignBetaGroup(apple, buildId, group);
  }
  const verifiedIds = await assignedBetaGroupIds(apple, buildId);
  const missing = selected.filter((group) => !verifiedIds.has(group.id));
  if (missing.length > 0) {
    throw new Error(
      `TestFlight ${[...new Set(missing.map(betaGroupKind))].join(' and ')} group assignment was not confirmed by App Store Connect`
    );
  }
  let notesReady = true;
  if (config.loadTestNotes) {
    try {
      await ensureBuildWhatsNew(apple, buildId, () =>
        config.loadTestNotes(apple, buildId)
      );
      console.log(`Verified per-build What to Test for ${buildId}.`);
    } catch (error) {
      if (!(error instanceof BetaHistoryUnavailableError)) throw error;
      notesReady = false;
      console.log(
        'Per-build What to Test could not be verified from the original upload history. Keep internal testing available; prepare version-specific notes manually before new external review.'
      );
    }
  }
  if (
    selected.some((group) => group.attributes?.isInternalGroup === false) &&
    notesReady
  ) {
    const reviewState = await submitExternalBetaReview(
      apple,
      appId,
      buildId,
      config.whatsNew
    );
    if (reviewState === 'deferred') {
      console.log(
        'Internal TestFlight testing is available; external testers must wait for beta review.'
      );
      recordExternalReviewDeferred();
    }
  }
  console.log(
    `Verified TestFlight build ${buildId} in ${selected.length} beta group(s): ${selected.map(betaGroupKind).join(', ')}.`
  );
  return selected;
}

export async function pendingExternalBetaReview(apple, appId, buildId) {
  const target = await apple(`/v1/builds/${buildId}?include=preReleaseVersion`);
  const versionId = target.data?.relationships?.preReleaseVersion?.data?.id;
  if (!versionId)
    throw new Error('TestFlight build prerelease version is missing');
  for (const state of ['WAITING_FOR_REVIEW', 'IN_REVIEW']) {
    const query = new URLSearchParams({
      ...iosBuilds(appId),
      'filter[betaAppReviewSubmission.betaReviewState]': state,
      include: 'preReleaseVersion',
      limit: '200',
    });
    const builds = await listAppleResources(apple, `/v1/builds?${query}`);
    const sameVersion = builds.find(
      (build) =>
        build.id !== buildId &&
        build.relationships?.preReleaseVersion?.data?.id === versionId
    );
    if (sameVersion) return sameVersion;
  }
  return null;
}

// Uses the same routed-domain rule as reviewer provisioning.
// Metadata cannot prove the account is enabled, unreserved, or usable for review.
export function betaReviewAccessConfigured(attributes) {
  return (
    attributes?.demoAccountRequired === true &&
    typeof attributes.demoAccountName === 'string' &&
    isTuturuuuReviewEmail(attributes.demoAccountName) &&
    typeof attributes.demoAccountPassword === 'string' &&
    attributes.demoAccountPassword.trim().length > 0 &&
    typeof attributes.notes === 'string' &&
    attributes.notes.trim().length > 0
  );
}

export async function submitExternalBetaReview(
  apple,
  appId,
  buildId,
  whatsNew
) {
  const query = new URLSearchParams({ 'filter[build]': buildId, limit: '2' });
  const path = `/v1/betaAppReviewSubmissions?${query}`;
  const existing = await apple(path);
  if ((existing.data?.length ?? 0) > 1) {
    throw new Error(
      'Multiple TestFlight beta review submissions found for the build'
    );
  }
  if (!existing.data?.length) {
    const pending = await pendingExternalBetaReview(apple, appId, buildId);
    if (pending && pending.id !== buildId) {
      console.log(
        `External TestFlight review deferred for build ${buildId}; build ${pending.id} is still in review.`
      );
      return 'deferred';
    }
    const reviewDetail = await apple(`/v1/apps/${appId}/betaAppReviewDetail`);
    const reviewAttributes = reviewDetail.data?.attributes;
    if (!betaReviewAccessConfigured(reviewAttributes)) {
      console.log(
        'External TestFlight review NOT submitted: reviewer access metadata is missing or the reviewer address is unsafe. Use a routed @tutur3u.com reviewer address and set the private demo account fields and credential-free review notes in App Store Connect Test Information; the review queue will retry.'
      );
      return 'deferred';
    }
    const localizations = await listAppleResources(
      apple,
      `/v1/builds/${buildId}/betaBuildLocalizations?limit=200`
    );
    if (!localizations.some((item) => item.attributes?.locale === 'en-US')) {
      await apple('/v1/betaBuildLocalizations', {
        method: 'POST',
        body: JSON.stringify({
          data: {
            type: 'betaBuildLocalizations',
            attributes: { locale: 'en-US', whatsNew },
            relationships: { build: { data: { type: 'builds', id: buildId } } },
          },
        }),
      });
    }
    const detail = await apple(`/v1/builds/${buildId}/buildBetaDetail`);
    if (!detail.data?.id) throw new Error('TestFlight beta detail is missing');
    await apple(`/v1/buildBetaDetails/${detail.data.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: {
          type: 'buildBetaDetails',
          id: detail.data.id,
          attributes: { autoNotifyEnabled: true },
        },
      }),
    });
    try {
      await apple('/v1/betaAppReviewSubmissions', {
        method: 'POST',
        body: JSON.stringify({
          data: {
            type: 'betaAppReviewSubmissions',
            relationships: { build: { data: { type: 'builds', id: buildId } } },
          },
        }),
      });
    } catch (error) {
      if (!error?.betaReviewQuotaReached) throw error;
      console.log(
        `External TestFlight review deferred for build ${buildId}; Apple's beta review submission limit is reached. The review queue will retry.`
      );
      return 'deferred';
    }
  }
  const confirmed = await apple(path);
  const state = confirmed.data?.[0]?.attributes?.betaReviewState;
  if (!['WAITING_FOR_REVIEW', 'IN_REVIEW', 'APPROVED'].includes(state)) {
    throw new Error(
      `External TestFlight beta review is not active: ${state ?? 'MISSING'}`
    );
  }
  console.log(`External TestFlight beta review: ${state}.`);
  return state;
}

export function latestReadyTestFlightBuild(page) {
  for (const build of page.data ?? []) {
    if (
      build.attributes?.buildAudienceType === 'INTERNAL_ONLY' ||
      build.attributes?.expired ||
      !/^\d+$/.test(build.attributes?.version ?? '')
    ) {
      continue;
    }
    const detailId = build.relationships?.buildBetaDetail?.data?.id;
    const detail = page.included?.find(
      (item) => item.type === 'buildBetaDetails' && item.id === detailId
    );
    // A newer build still processing must not cause an older build to be sent
    // to review. The next deployment or retry can submit the newer one.
    return testFlightReady(build, detail) ? build : null;
  }
  return null;
}

export function supersededTestFlightBuildIds(page, now = Date.now()) {
  const builds = (page.data ?? []).filter(
    (build) => build.attributes?.buildAudienceType !== 'INTERNAL_ONLY'
  );
  const reviews = new Map(
    (page.included ?? [])
      .filter((item) => item.type === 'betaAppReviewSubmissions')
      .map((item) => [item.id, item.attributes?.betaReviewState])
  );
  const reviewState = (build) =>
    reviews.get(build.relationships?.betaAppReviewSubmission?.data?.id);
  const approved = builds.filter((build) => reviewState(build) === 'APPROVED');
  if (!approved.length) return [];
  const newestApprovedDate = Date.parse(approved[0].attributes?.uploadedDate);
  if (!Number.isFinite(newestApprovedDate)) return [];
  const retained = new Set(
    [...builds.slice(0, 2), ...approved.slice(0, 2)].map((build) => build.id)
  );
  const cutoff = now - 14 * 24 * 60 * 60_000;
  return builds
    .filter((build) => {
      const uploaded = Date.parse(build.attributes?.uploadedDate);
      return (
        !retained.has(build.id) &&
        build.attributes?.processingState === 'VALID' &&
        build.attributes?.expired !== true &&
        Number.isFinite(uploaded) &&
        uploaded < cutoff &&
        uploaded < newestApprovedDate &&
        !build.relationships?.appStoreVersion?.data &&
        !['WAITING_FOR_REVIEW', 'IN_REVIEW'].includes(reviewState(build))
      );
    })
    .map((build) => build.id);
}

export async function expireSupersededTestFlightBuilds(apple, appId) {
  const query = new URLSearchParams({
    ...iosBuilds(appId),
    sort: '-uploadedDate',
    include: 'betaAppReviewSubmission,appStoreVersion',
    limit: '200',
  });
  const page = await apple(`/v1/builds?${query}`);
  const ids = supersededTestFlightBuildIds(page);
  for (const id of ids) {
    await apple(`/v1/builds/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: { type: 'builds', id, attributes: { expired: true } },
      }),
    });
  }
  if (ids.length)
    console.log(`Expired ${ids.length} superseded TestFlight build(s).`);
  return ids.length;
}

export async function retryDeferredTestFlightReview(apple, appId, config) {
  if (config.enabled === 'false') return 'disabled';
  if (!config.externalGroups?.trim()) return 'no-external-groups';
  const groups = await listAppleResources(
    apple,
    `/v1/apps/${appId}/betaGroups?limit=200`
  );
  const selected = selectBetaGroups(
    groups,
    config.enabled,
    config.groups,
    config.externalGroups
  );
  if (!selected.some((group) => group.attributes?.isInternalGroup === false))
    return 'no-external-groups';
  const query = new URLSearchParams({
    ...iosBuilds(appId),
    'filter[processingState]': 'VALID',
    sort: '-uploadedDate',
    include: 'buildBetaDetail',
    'filter[buildAudienceType]': 'APP_STORE_ELIGIBLE',
    limit: '200',
  });
  const page = await apple(`/v1/builds?${query}`);
  const build = latestReadyTestFlightBuild(page);
  if (!build) {
    console.log('No processed internal TestFlight build is ready for review.');
    return 'no-ready-build';
  }
  const existing = await apple(
    `/v1/betaAppReviewSubmissions?${new URLSearchParams({ 'filter[build]': build.id, limit: '2' })}`
  );
  const reviewState = existing.data?.[0]?.attributes?.betaReviewState;
  if (reviewState === 'REJECTED') {
    console.log(
      `Latest TestFlight build ${build.id} was rejected; waiting for a newer build.`
    );
    return 'rejected';
  }
  // Approved or in-review builds already reached review; only pending delivery
  // can be stale work that needs a replacement release.
  if (!['APPROVED', 'WAITING_FOR_REVIEW', 'IN_REVIEW'].includes(reviewState))
    await assertNewestIosBuild(apple, appId, build.attributes?.version);
  await distributeTestFlightBuild(apple, appId, build.id, config);
  await expireSupersededTestFlightBuilds(apple, appId);
  return 'processed';
}

export async function verifyPlay(buildNumber) {
  const account = JSON.parse(
    await readFile(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH, 'utf8')
  );
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt(
    { alg: 'RS256', typ: 'JWT' },
    {
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 600,
    },
    account.private_key
  );
  const token = await json('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    'Content-Type': 'application/json',
  };
  const base = `${GOOGLE_ORIGIN}/androidpublisher/v3/applications/${APP_ID}/edits`;
  const edit = await json(base, { method: 'POST', headers, body: '{}' });
  const editUrl = `${base}/${encodeURIComponent(edit.id)}`;
  try {
    const track = await json(`${editUrl}/tracks/internal`, { headers });
    if (!playReleaseReady(track, buildNumber)) {
      throw new Error(
        `Build ${buildNumber} is not a completed Google Play internal release`
      );
    }
  } finally {
    // Never committed; a failed cleanup must not mask the verification result.
    await json(editUrl, { method: 'DELETE', headers }).catch(() => {});
  }
  console.log(
    `Verified Google Play internal build ${buildNumber} for ${APP_ID}.`
  );
}

export async function connectApple() {
  const key = await readFile(
    process.env.APP_STORE_CONNECT_PRIVATE_KEY_PATH,
    'utf8'
  );
  const apple = (path, options = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt(
      {
        alg: 'ES256',
        kid: process.env.APP_STORE_CONNECT_API_KEY_ID,
        typ: 'JWT',
      },
      {
        iss: process.env.APP_STORE_CONNECT_ISSUER_ID,
        iat: now,
        exp: now + 600,
        aud: 'appstoreconnect-v1',
      },
      key
    );
    return json(`${APPLE_ORIGIN}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });
  };
  const apps = await apple(
    `/v1/apps?${new URLSearchParams({ 'filter[bundleId]': APP_ID, limit: '2' })}`
  );
  if (apps.data?.length !== 1)
    throw new Error(
      'Expected exactly one App Store Connect app with the production bundle id'
    );
  return { apple, appId: apps.data[0].id };
}

function betaDistributionConfig(expectedBuildNumber) {
  return {
    enabled: process.env.TESTFLIGHT_BETA_ENABLED ?? 'true',
    groups: process.env.TESTFLIGHT_BETA_GROUPS ?? '',
    externalGroups: process.env.TESTFLIGHT_EXTERNAL_BETA_GROUPS ?? '',
    loadTestNotes: async (apple, buildId) => {
      const resource = await apple(
        `/v1/builds/${buildId}?include=preReleaseVersion`
      );
      const build = resource.data;
      const versionId = build?.relationships?.preReleaseVersion?.data?.id;
      const version = resource.included?.find(
        (item) => item.type === 'preReleaseVersions' && item.id === versionId
      )?.attributes?.version;
      const number = build?.attributes?.version;
      if (!version || !number)
        throw new BetaHistoryUnavailableError(
          'Selected beta build identity is missing'
        );
      if (expectedBuildNumber !== undefined) {
        if (
          String(number) !== String(expectedBuildNumber) ||
          version !== process.env.MOBILE_BUILD_NAME
        ) {
          throw new BetaHistoryUnavailableError(
            'Uploaded beta build identity mismatch'
          );
        }
        return uploadedBuildTestNotes(version, number, process.env.GITHUB_SHA);
      }
      return originalBuildHistory(number, version);
    },
  };
}

export async function verifyTestFlight(buildNumber) {
  const internalOnly = process.env.TESTFLIGHT_INTERNAL_ONLY === 'true';
  const { apple, appId } = await connectApple();
  const query = new URLSearchParams({
    ...iosBuilds(appId),
    'filter[version]': String(buildNumber),
    include: 'buildBetaDetail',
    limit: '2',
  });
  let deadline = Date.now() + 30 * 60_000;
  let assigned = false;
  while (Date.now() < deadline) {
    const builds = await apple(`/v1/builds?${query}`);
    if (builds.data?.length > 1)
      throw new Error('Build number is ambiguous across app versions');
    const build = builds.data?.[0];
    const state = build?.attributes?.processingState ?? 'NOT_VISIBLE';
    if (['FAILED', 'INVALID'].includes(state))
      throw new Error(`Apple rejected build ${buildNumber}: ${state}`);
    const detailId = build?.relationships?.buildBetaDetail?.data?.id;
    const detail = builds.included?.find(
      (item) => item.type === 'buildBetaDetails' && item.id === detailId
    );
    const ready = testFlightReady(build, detail);
    if (
      !internalOnly &&
      build?.attributes?.buildAudienceType === 'INTERNAL_ONLY'
    ) {
      throw new Error(
        'Ordinary release cannot distribute an internal-only build'
      );
    }
    if (ready || internalTestFlightCanAssign(build, detail)) {
      const config = betaDistributionConfig(buildNumber);
      if (internalOnly) internalTestFlightConfig(build, config);
      if (!assigned) {
        await assertNewestIosBuild(apple, appId, buildNumber, internalOnly);
        if (internalOnly)
          await verifyInternalTestFlightGroup(
            apple,
            appId,
            listAppleResources,
            { groupId: config.groups }
          );
        await distributeTestFlightBuild(apple, appId, build.id, config);
        assigned = true;
        deadline = Math.max(deadline, Date.now() + 60_000);
      }
      if (!ready) {
        await delay(30_000);
        continue;
      }
      if (!internalOnly) await expireSupersededTestFlightBuilds(apple, appId);
      console.log(
        `Verified TestFlight processing and internal testing for build ${buildNumber} (${build.id}).`
      );
      return;
    }
    console.log(
      `Waiting for TestFlight build ${buildNumber}: ${state}, ${detail?.attributes?.internalBuildState ?? 'NO_BETA_STATE'}`
    );
    await delay(30_000);
  }
  throw new Error(
    'TestFlight is not available for internal testing after 30 minutes. Check processing, export compliance, and automatic distribution to the existing internal tester group.'
  );
}
export async function retryLatestTestFlightReview() {
  const config = betaDistributionConfig();
  if (!config.externalGroups.trim()) return 'no-external-groups';
  const { apple, appId } = await connectApple();
  return retryDeferredTestFlightReview(apple, appId, config);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [platform, buildNumber] = process.argv.slice(2);
    if (platform === 'ios-internal-group' && buildNumber === undefined) {
      await runInternalTestFlightGroupCheck(connectApple, listAppleResources);
    } else if (platform === 'ios-pending' && buildNumber === undefined) {
      await retryLatestTestFlightReview();
    } else {
      if (!/^[1-9]\d*$/.test(buildNumber ?? ''))
        throw new Error('A numeric build number is required');
      if (platform === 'android') await verifyPlay(buildNumber);
      else if (platform === 'ios') await verifyTestFlight(buildNumber);
      else
        throw new Error(
          'Expected android, ios, ios-internal-group, or ios-pending'
        );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
