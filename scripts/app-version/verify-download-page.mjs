#!/usr/bin/env node
// Fails when the public download page does not offer every package on the
// release this run published, or the newest package of another platform, so a proven
// installer can never stay hidden behind a green run.
//   node verify-download-page.mjs   (env: APP_VERSION, APP_BUILD,
//   PUBLISHED_PACKAGES=<platform>:<sha256>[,…])
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  isDesktopManifest,
  ledgerBuildOf,
  provenMacosMarker,
} from './desktop-manifest.mjs';

const DOWNLOADS = 'https://github.com/tutur3u/platform/releases/download';
const PACKAGES = {
  windows: 'Tuturuuu-windows-x64-setup.exe',
  macos: 'Tuturuuu-macos-universal.dmg',
  linux: 'Tuturuuu-linux-x64.deb',
};
const STATUS_URL = `${DOWNLOADS}/app-release-status/desktop.json`;
const PAGES = [
  'https://tuturuuu.com/download',
  'https://tuturuuu.com/vi/download',
];
// The page caches release data for five minutes and may serve one more stale
// response while it refreshes.
const ATTEMPTS = 25;
const INTERVAL_MS = 30_000;

async function get(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': 'Tuturuuu-Release-Check' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response;
}

/**
 * The download links the page must offer: the packages on the release this run
 * published, plus the newest package the status lists for every other
 * platform. `packages` maps each published platform to its SHA-256 from the
 * run's own evidence, so a status that lost one fails. Returns null when a
 * valid newer status owns the page.
 */
export function expectedLinks(status, { version, build, packages }) {
  const current = status?.desktopRelease;
  const earlier = status?.desktopReleases ?? [];
  if (
    status?.schema !== 1 ||
    status.platform !== 'desktop' ||
    status.channel !== 'beta' ||
    status.store !== 'github-release' ||
    typeof status.version !== 'string' ||
    !/^\d+\.\d+\.\d+$/u.test(status.version) ||
    !Number.isSafeInteger(status.build) ||
    current?.tag_name !== `desktop-v${status.version}-${status.build}` ||
    !isDesktopManifest(current) ||
    !Array.isArray(earlier) ||
    !earlier.every(
      (release) =>
        isDesktopManifest(release) &&
        ledgerBuildOf(release.tag_name) < status.build
    )
  )
    throw new Error('Desktop status is unreadable');
  // A newer release owns the page; its own run checks it.
  if (status.build > build) return null;
  if (status.build !== build || status.version !== version)
    throw new Error(
      `Desktop status reports build ${status.build}, not ${build}`
    );
  const tag = current.tag_name;
  const links = new Map();
  for (const [platform, sha256] of Object.entries(packages)) {
    const name = PACKAGES[platform];
    const url = `${DOWNLOADS}/${tag}/${name}`;
    const digest = `sha256:${sha256}`;
    const listed = current.assets.filter((asset) => asset.name === name);
    if (
      listed.length !== 1 ||
      listed[0].digest !== digest ||
      listed[0].browser_download_url !== url
    )
      throw new Error(
        `Desktop status does not list the published ${platform} package`
      );
    if (platform === 'macos' && !provenMacosMarker(current.body, tag, digest))
      throw new Error(
        'Desktop status carries no installed-launch proof for the macOS package'
      );
    links.set(name, url);
  }
  const newestFirst = [current, ...earlier].sort(
    (a, b) => ledgerBuildOf(b.tag_name) - ledgerBuildOf(a.tag_name)
  );
  for (const { assets } of newestFirst)
    for (const { name, browser_download_url: url } of assets)
      if (!links.has(name)) links.set(name, url);
  return [...links.values()];
}

// Elements whose content is text, never links.
const TEXT_ELEMENTS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
]);

// HTML ends names only at these characters, unlike \s.
const SPACE = '\\t\\n\\f\\r ';
const TAG = new RegExp(
  `<(?:!--[^]*?(?:-->|$)|(/?)([a-z][^${SPACE}/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>)`,
  'giu'
);
const ATTRIBUTE = new RegExp(
  `([^${SPACE}"'=<>/]+)(?:[${SPACE}]*=[${SPACE}]*(?:"([^"]*)"|'([^']*)'|[^${SPACE}"'>]+))?`,
  'gu'
);

function attributesOf(source) {
  const attributes = new Map();
  for (const [, rawName, double, single] of source.matchAll(ATTRIBUTE)) {
    const name = rawName.toLowerCase();
    if (!attributes.has(name)) attributes.set(name, double ?? single ?? '');
  }
  return attributes;
}

/**
 * The targets of the page's usable links. Reads tag by tag, so text that only
 * looks like a link in an attribute, a comment or a script does not count, and
 * neither does a link inside a template or an inert element. `hidden` elements
 * count, because streamed content arrives in them and is moved into place.
 */
export function linkTargets(html) {
  const targets = new Set();
  const tags = new RegExp(TAG);
  // The unusable element being read, and how many of its name are open.
  let skipped = null;
  let open = 0;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    const [, closing, element, source] = match;
    const name = element?.toLowerCase();
    if (!name) continue;
    if (!closing && TEXT_ELEMENTS.has(name)) {
      const end = html
        .slice(tags.lastIndex)
        .search(new RegExp(`</${name}(?=[${SPACE}/>])`, 'iu'));
      tags.lastIndex = end < 0 ? html.length : tags.lastIndex + end;
      continue;
    }
    if (skipped) {
      if (name === skipped) open += closing ? -1 : 1;
      if (!open) skipped = null;
      continue;
    }
    if (closing) continue;
    const attributes = attributesOf(source);
    if (name === 'template' || attributes.has('inert')) {
      skipped = name;
      open = 1;
    } else if (name === 'a' && attributes.has('href')) {
      targets.add(attributes.get('href'));
    }
  }
  return targets;
}

/** The digest of each package on the release, as the publish job read it. */
export function publishedPackages(value) {
  const packages = {};
  for (const item of (value ?? '').split(',')) {
    const [, platform, sha256] =
      /^(windows|macos|linux):([a-f0-9]{64})$/u.exec(item) ?? [];
    if (!platform || Object.hasOwn(packages, platform))
      throw new Error('PUBLISHED_PACKAGES must list the published digests');
    packages[platform] = sha256;
  }
  return packages;
}

export async function verifyDownloadPage({
  version,
  build,
  packages,
  fetchImpl = fetch,
  wait = sleep,
  attempts = ATTEMPTS,
}) {
  let problem;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await wait(INTERVAL_MS);
    try {
      const status = await (await get(STATUS_URL, fetchImpl)).json();
      const links = expectedLinks(status, { version, build, packages });
      if (!links) return 'superseded';
      const missing = [];
      for (const page of PAGES) {
        const offered = linkTargets(await (await get(page, fetchImpl)).text());
        for (const link of links)
          if (!offered.has(link))
            missing.push(`${page} does not offer ${link}`);
      }
      if (!missing.length) return 'offered';
      problem = missing.join('\n');
    } catch (error) {
      problem = error.message;
    }
    console.log(`Check ${attempt} of ${attempts}: ${problem}`);
  }
  throw new Error(problem);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const version = process.env.APP_VERSION;
    const build = Number(process.env.APP_BUILD);
    const packages = publishedPackages(process.env.PUBLISHED_PACKAGES);
    if (!/^\d+\.\d+\.\d+$/u.test(version ?? '') || !(build > 0))
      throw new Error('APP_VERSION and APP_BUILD are required');
    const result = await verifyDownloadPage({ version, build, packages });
    console.log(
      result === 'offered'
        ? `The download page offers desktop build ${build}.`
        : `A newer desktop build replaced ${build}; its run checks the page.`
    );
  } catch (error) {
    console.error(
      `::error title=Desktop build missing from the download page::${error.message.replaceAll('\n', '%0A')}`
    );
    process.exitCode = 1;
  }
}
