#!/usr/bin/env node
// Prepares the macOS App Store version for review from the committed listing
// (apps/mobile/store/metadata/macos.json) and attaches the uploaded build.
// It never submits for review: see mac-listing-writes.mjs.
//
//   mac-listing.mjs [--apply] [--build <number>]
//
// Without --apply it only reports what it would write. When demo account
// secrets are not set, reviewer access is read from TestFlight's Test
// Information and written to App Review Information through the runner (never
// printed or logged).

import { readFile, appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isTuturuuuReviewEmail } from '../../packages/utils/src/email/reviewer-domain.mjs';
import {
  betaReviewAccessConfigured,
  connectApple,
} from '../mobile-deployment/verify-store.mjs';
import { guardedApple, resource, toOne } from './mac-listing-writes.mjs';
import { appReadiness } from './mac-readiness.mjs';
import { readScreenshotFiles, syncScreenshots } from './mac-screenshots.mjs';
import { readAll } from './pages.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PLATFORM = 'MAC_OS';
const LOCALES = { 'en-US': 'en', vi: 'vi' };
const EDITABLE = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
]);

export const REVIEW_NOTES = `Sign in with the demo account in the sign-in fields above.
1. Enter the email and choose "Continue with email".
2. Enter the password if the field is shown, otherwise choose "Use password instead".
3. Complete the security check if asked, then choose "Sign in".
Home, Apps, Tasks, Calendar, Finance, Notes and the Mira assistant are available in the account's personal workspace.
Camera and microphone access are requested only when you start a meeting, a voice note or voice input.
The app has no in-app purchases.`;

export function versionAttributes(listing, language) {
  return {
    description: listing.listing.description[language],
    keywords: listing.listing.keywords[language],
    promotionalText: listing.listing.promotionalText[language],
    supportUrl: listing.urls.support,
    marketingUrl: listing.urls.marketing,
  };
}

/** The newest processed build, or the requested one, with its version. */
export function selectBuild(builds, included, requested) {
  const candidates = builds
    .filter(
      (build) =>
        build.attributes?.processingState === 'VALID' &&
        !build.attributes?.expired &&
        build.attributes?.buildAudienceType !== 'INTERNAL_ONLY'
    )
    .map((build) => ({
      id: build.id,
      number: Number(build.attributes.version),
      encryption: build.attributes.usesNonExemptEncryption,
      version: included.find(
        (item) =>
          item.type === 'preReleaseVersions' &&
          item.id === build.relationships?.preReleaseVersion?.data?.id
      )?.attributes?.version,
    }))
    .filter((build) => build.version && Number.isSafeInteger(build.number))
    .sort((left, right) => right.number - left.number);
  const chosen = requested
    ? candidates.find((build) => build.number === Number(requested))
    : candidates[0];
  if (!chosen)
    throw new Error(
      requested
        ? `macOS build ${requested} is not processed and available`
        : 'No processed macOS build; upload one first'
    );
  return chosen;
}

export function selectEditable(versions) {
  const editable = versions.filter((version) =>
    EDITABLE.has(
      version.attributes?.appVersionState ?? version.attributes?.appStoreState
    )
  );
  if (editable.length !== 1)
    throw new Error(
      `Expected one editable macOS version, found ${editable.length}`
    );
  return editable[0];
}

export function demoAccountFromEnv(env = process.env) {
  const name = (env.APP_REVIEW_DEMO_ACCOUNT_NAME ?? '').trim();
  const password = (env.APP_REVIEW_DEMO_ACCOUNT_PASSWORD ?? '').trim();
  if (!name && !password) return null;
  if (!name || !password)
    throw new Error(
      'Both APP_REVIEW_DEMO_ACCOUNT_NAME and APP_REVIEW_DEMO_ACCOUNT_PASSWORD must be set together'
    );
  if (!isTuturuuuReviewEmail(name))
    throw new Error(
      'APP_REVIEW_DEMO_ACCOUNT_NAME must be a routed @tutur3u.com reviewer address'
    );
  return { demoAccountName: name, demoAccountPassword: password };
}

export function reviewAttributes(
  testInformation,
  { demoAccount = null, existingReview = null } = {}
) {
  const contactSource = testInformation ?? existingReview ?? {};
  const contact = Object.fromEntries(
    ['contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail'].map(
      (key) => [key, contactSource[key] || existingReview?.[key] || '']
    )
  );
  if (Object.values(contact).some((value) => !String(value).trim()))
    return null;
  if (demoAccount) {
    if (
      !isTuturuuuReviewEmail(demoAccount.demoAccountName) ||
      !String(demoAccount.demoAccountPassword ?? '').trim()
    )
      return null;
    return {
      ...contact,
      demoAccountName: demoAccount.demoAccountName,
      demoAccountPassword: demoAccount.demoAccountPassword,
      demoAccountRequired: true,
      notes: REVIEW_NOTES,
    };
  }
  if (!betaReviewAccessConfigured(testInformation)) return null;
  return {
    ...contact,
    demoAccountName: testInformation.demoAccountName,
    demoAccountPassword: testInformation.demoAccountPassword,
    demoAccountRequired: true,
    notes: REVIEW_NOTES,
  };
}

const send = (apple, method, path, body) =>
  apple(path, { method, body: JSON.stringify(body) });

export function isNotFoundError(error) {
  return (
    error?.status === 404 ||
    /Store API request failed \(404,/u.test(error?.message ?? '')
  );
}

async function readOptional(apple, path) {
  try {
    return await apple(path);
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

async function upsert(apple, type, existing, attributes, relationships) {
  if (existing) {
    await send(
      apple,
      'PATCH',
      `/v1/${type}/${existing}`,
      resource(type, { id: existing, attributes })
    );
    return existing;
  }
  const created = await send(
    apple,
    'POST',
    `/v1/${type}`,
    resource(type, { attributes, relationships })
  );
  return created.data.id;
}

async function appInformation(apple, appId, listing) {
  const infos = await readAll(apple, `/v1/apps/${appId}/appInfos`);
  const editableInfo = infos.data.find((item) =>
    EDITABLE.has(item.attributes?.state ?? item.attributes?.appStoreState)
  );
  const info = editableInfo ?? infos.data[0];
  if (!info) throw new Error('App information is missing');
  if (editableInfo) {
    const localizations = await readAll(
      apple,
      `/v1/appInfos/${info.id}/appInfoLocalizations`
    );
    // Shared with iOS: fill a missing privacy URL or create an absent locale,
    // never replacing an existing name, subtitle or privacy URL.
    for (const item of localizations.data)
      if (!item.attributes?.privacyPolicyUrl)
        await upsert(apple, 'appInfoLocalizations', item.id, {
          privacyPolicyUrl: listing.urls.privacy,
        });
    for (const [locale, language] of Object.entries(LOCALES)) {
      if (localizations.data.some((item) => item.attributes?.locale === locale))
        continue;
      await upsert(
        apple,
        'appInfoLocalizations',
        undefined,
        {
          locale,
          name: listing.listing.name[language],
          subtitle: listing.listing.subtitle[language],
          privacyPolicyUrl: listing.urls.privacy,
        },
        { appInfo: toOne('appInfos', info.id) }
      );
    }
    const category = await readOptional(
      apple,
      `/v1/appInfos/${info.id}/primaryCategory`
    );
    if (!category?.data)
      await send(
        apple,
        'PATCH',
        `/v1/appInfos/${info.id}`,
        resource('appInfos', {
          id: info.id,
          relationships: {
            primaryCategory: toOne('appCategories', 'PRODUCTIVITY'),
          },
        })
      );
  }
  return info.id;
}

export async function prepareMacListing({
  apple: client,
  appId,
  listing,
  apply,
  requestedBuild,
  demoAccount = null,
  fetcher,
  root = ROOT,
  log = console.log,
}) {
  const apple = guardedApple(client, { apply, log });
  const builds = await readAll(
    apple,
    `/v1/builds?${new URLSearchParams({ 'filter[app]': appId, 'filter[preReleaseVersion.platform]': PLATFORM, include: 'preReleaseVersion', sort: '-uploadedDate', limit: '50' })}`
  );
  const build = selectBuild(builds.data, builds.included, requestedBuild);
  const versions = await readAll(
    apple,
    `/v1/apps/${appId}/appStoreVersions?${new URLSearchParams({ 'filter[platform]': PLATFORM, limit: '20' })}`
  );
  const version = selectEditable(versions.data);
  const iosVersions = await readAll(
    apple,
    `/v1/apps/${appId}/appStoreVersions?${new URLSearchParams({ 'filter[platform]': 'IOS', limit: '5' })}`
  );
  const copyright =
    iosVersions.data.find((item) => item.attributes?.copyright)?.attributes
      .copyright ?? `${new Date().getUTCFullYear()} Tuturuuu`;

  // One version scheme with iOS: the version is the attached build's version.
  await upsert(apple, 'appStoreVersions', version.id, {
    versionString: build.version,
    copyright,
  });

  const localizations = await readAll(
    apple,
    `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`
  );
  const screenshots = [];
  for (const [locale, language] of Object.entries(LOCALES)) {
    const existing = localizations.data.find(
      (item) => item.attributes?.locale === locale
    )?.id;
    const attributes = versionAttributes(listing, language);
    const localization = await upsert(
      apple,
      'appStoreVersionLocalizations',
      existing,
      existing ? attributes : { locale, ...attributes },
      { appStoreVersion: toOne('appStoreVersions', version.id) }
    );
    const files = await readScreenshotFiles(
      root,
      listing.screenshots.mac.map((screen) => screen.files[language])
    );
    const plan = await syncScreenshots(apple, localization, files, {
      apply,
      fetcher,
    });
    screenshots.push([locale, plan]);
  }

  const testInformation = (await apple(`/v1/apps/${appId}/betaAppReviewDetail`))
    .data?.attributes;
  const currentReview = await readOptional(
    apple,
    `/v1/appStoreVersions/${version.id}/appStoreReviewDetail`
  );
  const review = reviewAttributes(testInformation, {
    demoAccount,
    existingReview: currentReview?.data?.attributes,
  });
  if (review) {
    await upsert(
      apple,
      'appStoreReviewDetails',
      currentReview?.data?.id,
      review,
      { appStoreVersion: toOne('appStoreVersions', version.id) }
    );
  }

  await send(
    apple,
    'PATCH',
    `/v1/appStoreVersions/${version.id}/relationships/build`,
    toOne('builds', build.id)
  );
  const appInfo = await appInformation(apple, appId, listing);

  const state = apply ? 'DONE' : 'PLANNED';
  const checklist = [
    ['Version matches the build', state, `${build.version} (${build.number})`],
    ['Copyright', state],
    ['Description, keywords, URLs (en-US, vi)', state],
    ...screenshots.map(([locale, plan]) => [
      `Screenshots ${locale}`,
      plan.foreign.length ? 'NEEDS-OWNER' : state,
      plan.foreign.length
        ? `remove unknown screenshots in App Store Connect: ${plan.foreign.join(', ')}`
        : `${plan.keep.length} kept, ${plan.upload.length} uploaded`,
    ]),
    [
      'App Review information',
      review ? state : 'NEEDS-OWNER',
      review
        ? demoAccount
          ? 'written from configured reviewer demo account secret and contact info'
          : 'copied from TestFlight Test Information'
        : 'complete TestFlight Test Information (contact and demo account) or set APP_REVIEW_DEMO_ACCOUNT_NAME/PASSWORD secrets',
    ],
    ['Build attached', state, String(build.number)],
    [
      'Export compliance',
      build.encryption === false ? 'DONE' : 'NEEDS-OWNER',
      'no non-exempt encryption',
    ],
    ...(await appReadiness(apple, appId, appInfo)).map(
      ([name, ready, note]) => [
        name,
        ready ? 'DONE' : 'NEEDS-OWNER',
        ready ? '' : note || 'set it in App Store Connect',
      ]
    ),
    [
      'App Privacy',
      'NEEDS-OWNER',
      'no API; confirm it is published (shared with iOS)',
    ],
    ['Submit for Review', 'NEEDS-OWNER', 'never done by this tool'],
  ];
  return { checklist, writes: apple.writes };
}

const escapeCell = (value) =>
  String(value ?? '')
    .replaceAll('\r\n', ' ')
    .replaceAll('\n', ' ')
    .replaceAll('\r', ' ')
    .replaceAll('|', '\\|');

export function renderChecklist(checklist) {
  return [
    '| Requirement | Status | Note |',
    '| --- | --- | --- |',
    ...checklist.map(
      ([name, status, note = '']) =>
        `| ${escapeCell(name)} | ${escapeCell(status)} | ${escapeCell(note)} |`
    ),
  ].join('\n');
}

async function main(args) {
  const apply = args.includes('--apply');
  const index = args.indexOf('--build');
  const requestedBuild = index === -1 ? '' : (args[index + 1] ?? '').trim();
  if (requestedBuild && !/^[1-9]\d{0,9}$/u.test(requestedBuild))
    throw new Error('--build must be a build number');
  const listing = JSON.parse(
    await promisify(readFile)(
      resolve(ROOT, 'apps/mobile/store/metadata/macos.json'),
      'utf8'
    )
  );
  const demoAccount = demoAccountFromEnv();
  const { apple, appId } = await connectApple();
  const { checklist } = await prepareMacListing({
    apple,
    appId,
    listing,
    apply,
    requestedBuild,
    demoAccount,
  });
  const report = renderChecklist(checklist);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### macOS App Store listing (${apply ? 'applied' : 'dry run'})\n\n${report}\n`
    );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
