#!/usr/bin/env node
// Refreshes the release lists that ship with the website:
// - desktop-release-status.json is the copy /download starts from when GitHub
//   answers slowly or not at all;
// - product-releases.json is the list on /changelog.
// A web build refreshes the desktop release before it bundles. A source that
// cannot be read leaves its committed copy in place, so GitHub never stops a
// build. Lumen's notes are text for customers, so they change only when someone
// runs this with --lumen and the commit is reviewed. That adds releases newer
// than the listed ones; what is already listed was reviewed and stays as it is.
//   node scripts/app-version/update-release-lists.mjs [--lumen]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDesktopManifest, ledgerBuildOf } from './desktop-manifest.mjs';

const REPOSITORY = 'tutur3u/platform';
export const STATUS_URL = `https://github.com/${REPOSITORY}/releases/download/app-release-status/desktop.json`;
export const RELEASES_URL = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`;
const DATA = fileURLToPath(
  new URL('../../apps/web/src/data/', import.meta.url)
);
const MAX_LENGTH = 4 * 1024 * 1024;
const MAX_LUMEN = 10;

// Only these parts of the release notes say what a version brings. Any other
// heading, such as upgrade steps or remarks, stays on GitHub.
const NEWS = {
  en: /^\*\*New (?:in|since) \d+\.\d+\.\d+\*\*$/u,
  vi: /^\*\*Mới (?:trong|từ sau) \d+\.\d+\.\d+\*\*$/u,
};
// Links, code, markup, issue numbers and commit ids are not product news.
// A bold name inside a point is: it gets quotation marks. A bold scope is not.
const BOLD_NAME = /\*\*([^*:]+)\*\*/gu;
const TECHNICAL =
  /https?:|www\.|[`<>[\]*]|#\d|\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/u;

/** The news points of release notes in one language. */
export function newsPoints(body, locale) {
  const points = [];
  let news = false;
  for (const line of String(body ?? '').split(/\r?\n/u)) {
    const text = line.trim();
    if (!text) continue;
    if (!text.startsWith('- ')) {
      news = NEWS[locale].test(text);
      continue;
    }
    const point = text.slice(2).trim().replace(BOLD_NAME, '“$1”');
    if (news && point && point.length <= 400 && !TECHNICAL.test(point))
      points.push(point);
  }
  return points;
}

/** The published Lumen releases with news in both languages, newest first. */
export function lumenReleases(catalog) {
  if (!Array.isArray(catalog)) throw new Error('The release list is invalid');
  const releases = catalog
    .filter(
      (release) =>
        /^lumen-v\d+\.\d+\.\d+$/u.test(release?.tag_name ?? '') &&
        release.draft === false &&
        release.prerelease === false &&
        Number.isFinite(Date.parse(release.published_at))
    )
    .sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));
  // Notes repeat the points of earlier versions; each stays with its first.
  const seen = new Set();
  const fresh = (points) =>
    points.filter((point) => !seen.has(point) && seen.add(point));
  return releases
    .map(({ tag_name: tag, published_at: publishedAt, body }) => ({
      version: tag.slice('lumen-v'.length),
      publishedAt,
      notes: {
        en: fresh(newsPoints(body, 'en')),
        vi: fresh(newsPoints(body, 'vi')),
      },
    }))
    .filter(({ notes }) => notes.en.length && notes.vi.length)
    .reverse()
    .slice(0, MAX_LUMEN);
}

/** Whether a status is a full list that the download page can start from. */
export function isDesktopStatus(status) {
  const current = status?.desktopRelease;
  return (
    status?.schema === 1 &&
    status.platform === 'desktop' &&
    status.channel === 'beta' &&
    status.store === 'github-release' &&
    Number.isFinite(Date.parse(status.publishedAt)) &&
    current?.tag_name === `desktop-v${status.version}-${status.build}` &&
    isDesktopManifest(current) &&
    Array.isArray(status.desktopReleases) &&
    status.desktopReleases.every(
      (release) =>
        isDesktopManifest(release) &&
        ledgerBuildOf(release.tag_name) < status.build
    )
  );
}

// The Windows and Linux packages of a status. The page never offers macOS from
// the committed copy.
const shippedPackages = ({ desktopRelease, desktopReleases }) =>
  new Set(
    [desktopRelease, ...(desktopReleases ?? [])]
      .flatMap((release) => release?.assets ?? [])
      .map(({ name }) => name)
      .filter((name) => !name.endsWith('.dmg'))
  );

async function readJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    // GitHub's API refuses requests without a User-Agent.
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Tuturuuu-Web-Build',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_LENGTH) throw new Error('The answer is too large');
  return JSON.parse(text);
}

const readData = (name) => JSON.parse(readFileSync(`${DATA}${name}`, 'utf8'));
const writeData = (name, value) =>
  writeFileSync(`${DATA}${name}`, `${JSON.stringify(value, null, 2)}\n`);

/** Refreshes each list it can and returns the names of those it refreshed. */
export async function updateReleaseLists({
  withLumen = false,
  fetchImpl = fetch,
  read = readData,
  write = writeData,
} = {}) {
  const committed = read('desktop-release-status.json');
  const products = read('product-releases.json');
  const updated = [];
  const attempt = async (name, work) => {
    try {
      await work();
      updated.push(name);
    } catch (error) {
      console.warn(`Kept the committed ${name} list: ${error.message}`);
    }
  };

  await attempt('desktop', async () => {
    const status = await readJson(STATUS_URL, fetchImpl);
    if (!isDesktopStatus(status)) throw new Error('The status is invalid');
    if (status.build < committed.build) throw new Error('The status is older');
    const offered = shippedPackages(status);
    const lost = [...shippedPackages(committed)].filter(
      (name) => !offered.has(name)
    );
    // To withdraw a package on purpose, change the committed copy by hand.
    if (lost.length) throw new Error(`The status lacks ${lost.join(', ')}`);
    write('desktop-release-status.json', status);
    products.desktop = {
      version: status.version,
      publishedAt: status.publishedAt,
    };
  });
  if (withLumen)
    await attempt('Lumen', async () => {
      const newest = Math.max(
        0,
        ...products.lumen.map(({ publishedAt }) => Date.parse(publishedAt))
      );
      const added = lumenReleases(
        await readJson(RELEASES_URL, fetchImpl)
      ).filter(({ publishedAt }) => Date.parse(publishedAt) > newest);
      if (!added.length) throw new Error('No newer release has notes');
      products.lumen = [...added, ...products.lumen].slice(0, MAX_LUMEN);
    });
  if (updated.length) write('product-releases.json', products);
  return updated;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const updated = await updateReleaseLists({
    withLumen: process.argv.includes('--lumen'),
  });
  console.log(`Refreshed release lists: ${updated.join(', ') || 'none'}.`);
}
