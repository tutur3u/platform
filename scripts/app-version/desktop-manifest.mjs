const REPOSITORY = 'tutur3u/platform';
const RELEASES = `https://github.com/${REPOSITORY}/releases`;
const MACOS_PACKAGE = 'Tuturuuu-macos-universal.dmg';
const PACKAGES = new Set([
  MACOS_PACKAGE,
  'Tuturuuu-windows-x64-setup.exe',
  'Tuturuuu-linux-x64.deb',
]);
// Ledger builds stay far below the GitHub run IDs that legacy tags appended.
const LEDGER_BUILD_LIMIT = 2_100_000_000;
// GitHub lists at most 10,000 releases.
const MAX_RELEASE_PAGES = 100;
const MARKER_NAME = 'tuturuuu-desktop-macos-installed';

/**
 * The installed-launch marker line of a release, or null. The download page
 * offers a macOS package only with this proof, so it must be the only marker
 * in the notes and be exactly the line the release notes writer adds for this
 * tag and disk image. Mirrors
 * installedMacosMarker in packages/utils/src/desktop-download-holds.ts.
 */
export function provenMacosMarker(body, tag, digest) {
  if (typeof body !== 'string' || typeof digest !== 'string') return null;
  const lines = body
    .split(/\r\n|\n|\r/u)
    .filter((line) => line.includes(MARKER_NAME));
  const sha256 = /^sha256:([a-f0-9]{64})$/u.exec(digest)?.[1];
  const proof = `<!-- ${MARKER_NAME} ${JSON.stringify({ tag, sha256 })} -->`;
  return sha256 && lines.length === 1 && lines[0] === proof ? proof : null;
}

export async function readDesktopManifest(request, { version, build, sha }) {
  const tag = `desktop-v${version}-${build}`;
  const release = await request(`/repos/${REPOSITORY}/releases/tags/${tag}`);
  return manifestOf(release, tag, sha);
}

const isVerifiedPackage = (asset, tag) =>
  PACKAGES.has(asset?.name) &&
  asset.state === 'uploaded' &&
  asset.browser_download_url === `${RELEASES}/download/${tag}/${asset.name}` &&
  Number.isSafeInteger(asset.size) &&
  asset.size > 0 &&
  typeof asset.digest === 'string' &&
  /^sha256:[a-f0-9]{64}$/u.test(asset.digest);

/** Whether a status lists this release exactly as the publisher writes it. */
export function isDesktopManifest(manifest) {
  const tag = manifest?.tag_name;
  return (
    ledgerBuildOf(tag) !== null &&
    manifest.draft === false &&
    manifest.prerelease === true &&
    manifest.html_url === `${RELEASES}/tag/${tag}` &&
    typeof manifest.body === 'string' &&
    Array.isArray(manifest.assets) &&
    manifest.assets.length > 0 &&
    manifest.assets.every((asset) => isVerifiedPackage(asset, tag)) &&
    new Set(manifest.assets.map(({ name }) => name)).size ===
      manifest.assets.length
  );
}

function manifestOf(release, tag, sha) {
  if (
    release?.tag_name !== tag ||
    release.target_commitish !== sha ||
    release.draft !== false ||
    release.prerelease !== true ||
    release.html_url !== `${RELEASES}/tag/${tag}` ||
    !Array.isArray(release.assets) ||
    !release.assets.length
  ) {
    throw new Error('Desktop manifest has no matching published prerelease');
  }
  // The release workflow publishes no other file.
  if (!release.assets.every((asset) => PACKAGES.has(asset?.name)))
    throw new Error('Desktop manifest contains an unknown file');
  // One package that does not verify is left out and never hides the others.
  const assets = [];
  const rejected = [];
  for (const name of new Set(release.assets.map((asset) => asset.name))) {
    const [asset, ...duplicates] = release.assets.filter(
      (item) => item.name === name
    );
    if (duplicates.length || !isVerifiedPackage(asset, tag)) {
      rejected.push(name);
      continue;
    }
    assets.push({
      name,
      state: asset.state,
      browser_download_url: asset.browser_download_url,
      size: asset.size,
      digest: asset.digest,
    });
  }
  if (!assets.length)
    throw new Error('Desktop manifest contains no verified package');
  if (rejected.length)
    console.warn(`Left out of ${tag}, not verified: ${rejected.join(', ')}.`);
  const macos = assets.find(({ name }) => name === MACOS_PACKAGE);
  return {
    tag_name: tag,
    draft: false,
    prerelease: true,
    html_url: release.html_url,
    // Only the note lines the download page reads.
    body: [
      /^- Windows packages are UNSIGNED for now\./mu.test(release.body ?? '')
        ? '- Windows packages are UNSIGNED for now.'
        : null,
      macos ? provenMacosMarker(release.body, tag, macos.digest) : null,
    ]
      .filter(Boolean)
      .join('\n'),
    assets,
  };
}

// The packages a manifest can supply. A macOS package counts only with proof.
const supplies = ({ tag_name: tag, body, assets }) =>
  assets
    .filter(
      ({ name, digest }) =>
        name !== MACOS_PACKAGE || provenMacosMarker(body, tag, digest)
    )
    .map(({ name }) => name);

/**
 * The ledger build of a release tag, or null. Releases before 0.27.27 appended
 * CI run IDs instead. Mirrors ledgerBuild in
 * packages/utils/src/desktop-download-holds.ts.
 */
export function ledgerBuildOf(tag) {
  const match = /^desktop-v(\d+)\.(\d+)\.(\d+)-([1-9]\d{0,9})$/u.exec(
    typeof tag === 'string' ? tag : ''
  );
  if (!match) return null;
  const [major, minor, patch, build] = match.slice(1).map(Number);
  const onSharedTrain =
    major > 0 || minor > 27 || (minor === 27 && patch >= 27);
  return onSharedTrain && build < LEDGER_BUILD_LIMIT ? build : null;
}

/**
 * Manifests of the earlier releases that still hold the newest package of a
 * platform the current release lacks, newest first. With these the download
 * page needs no GitHub REST request. A platform without any valid package is
 * left out and never hides the others.
 */
export async function readEarlierDesktopManifests(request, current, build) {
  const missing = new Set(PACKAGES);
  for (const name of supplies(current)) missing.delete(name);
  const found = new Map();
  // Releases are listed by creation date, not by build, so every page is read.
  for (let page = 1; missing.size; page++) {
    if (page > MAX_RELEASE_PAGES)
      throw new Error('Release list is too long to scan');
    const releases = await request(
      `/repos/${REPOSITORY}/releases?per_page=100&page=${page}`
    );
    if (!Array.isArray(releases))
      throw new Error('Release list is unreadable; manifest not written');
    for (const release of releases) {
      const tag = release?.tag_name;
      const number = ledgerBuildOf(tag);
      if (number === null || number >= build || release.draft !== false)
        continue;
      let manifest;
      try {
        if (!/^[a-f0-9]{40}$/u.test(release.target_commitish ?? ''))
          throw new Error('Release has no source commit');
        manifest = manifestOf(release, tag, release.target_commitish);
      } catch (error) {
        console.warn(`Skipped ${tag}: ${error.message}.`);
        continue;
      }
      for (const name of supplies(manifest)) {
        if (missing.has(name) && !(found.get(name)?.number > number))
          found.set(name, { number, manifest });
      }
    }
    if (releases.length < 100) break;
  }
  return [...new Map([...found.values()].map((item) => [item.number, item]))]
    .sort(([left], [right]) => right - left)
    .map(([, { manifest }]) => manifest);
}

/** Every desktop field of a status document, read from the releases now. */
export async function readDesktopDownloads(request, document) {
  const desktopRelease = await readDesktopManifest(request, document);
  return {
    desktopRelease,
    desktopReleases: await readEarlierDesktopManifests(
      request,
      desktopRelease,
      document.build
    ),
  };
}

const list = (value) => (Array.isArray(value) ? value : []);

// Every package a status lists, and the newest one it offers per platform.
function listedPackages({ desktopRelease, desktopReleases }) {
  const digests = new Map();
  const newest = new Map();
  for (const release of [desktopRelease, ...list(desktopReleases)]) {
    const tag = release?.tag_name;
    const build = ledgerBuildOf(tag) ?? 0;
    const assets = list(release?.assets).filter((asset) => asset?.name);
    const offered = assets.filter(
      (asset) =>
        isVerifiedPackage(asset, tag) &&
        assets.filter(({ name }) => name === asset.name).length === 1
    );
    // A package without a digest was never offered, so it can be corrected.
    for (const { name, digest } of assets)
      if (typeof digest === 'string') digests.set(`${tag}/${name}`, digest);
    for (const name of supplies({ ...release, assets: offered }))
      if (!(newest.get(name)?.build >= build)) newest.set(name, { tag, build });
  }
  return { digests, newest };
}

// Whether a release still publishes this disk image, without valid proof. A
// release that cannot be read proves nothing.
async function lostItsProof(request, tag, digest) {
  try {
    const release = await request(`/repos/${REPOSITORY}/releases/tags/${tag}`);
    const { assets } = manifestOf(release, tag, release?.target_commitish);
    return (
      assets.some(
        (asset) => asset.name === MACOS_PACKAGE && asset.digest === digest
      ) && !provenMacosMarker(release.body, tag, digest)
    );
  } catch {
    return false;
  }
}

/**
 * Whether a same-build status may replace the published one. The target is
 * always read from the releases just before, so it may correct the notes or
 * the earlier releases. It never changes a published package, drops one from
 * the current release, or offers an older package or none for a platform. The
 * one exception is a macOS package of an earlier release whose notes no longer
 * prove it: it must go.
 */
export async function updatesDesktopManifest(request, current, target) {
  if (
    target.platform !== 'desktop' ||
    current.version !== target.version ||
    current.build !== target.build ||
    current.sha !== target.sha ||
    !Array.isArray(target.desktopRelease?.assets)
  )
    return false;
  const before = listedPackages(current);
  const after = listedPackages(target);
  const own = current.desktopRelease?.tag_name;
  const lost = new Set();
  for (const [id, digest] of before.digests)
    if (
      after.digests.has(id)
        ? after.digests.get(id) !== digest
        : id.startsWith(`${own}/`)
    )
      lost.add(id);
  for (const [name, { tag, build }] of before.newest) {
    if (after.newest.get(name)?.build >= build) continue;
    const id = `${tag}/${name}`;
    // The current release's own notes were read for the target.
    const unproven =
      name === MACOS_PACKAGE &&
      (tag === own ||
        (await lostItsProof(request, tag, before.digests.get(id))));
    if (!unproven) lost.add(id);
  }
  if (lost.size) {
    console.warn(
      `The new status would drop or change ${[...lost].join(', ')}.`
    );
    return false;
  }
  const content = ({ desktopRelease, desktopReleases }) =>
    JSON.stringify([desktopRelease, desktopReleases ?? null]);
  return content(current) !== content(target);
}
