// Usage: installed-update.mjs, on a hosted Mac only.
// Gets what the check of an installed update needs, from the public website and
// from nowhere else: the version that people have, the list of updates, and the
// zip and the disk image that the list offers. They have to be the ones that were
// named, so nothing is tried that nobody has approved. `chat-check.mjs` then
// lets the older app update itself from the same website.
// CHECK_APP names the app. CHECK_VERSION, ZIP_SHA256 and DMG_SHA256 say which
// version has to be offered.
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SUM = /^[a-f0-9]{64}$/u;
const SITE = 'https://tuturuuu.com/desktop';
/**
 * `older` is what people update from, if no public history names a later one.
 * Stable is here because its versions are public already, so this check can be
 * tried without offering anything.
 */
export const UPDATES = {
  nightly: {
    site: `${SITE}/nightly/`,
    list: 'latest/releases.json',
    file: 'Tuturuuu-Nightly-macos-arm64',
    older: {
      version: '1.1.26123103',
      sha256:
        'e10af6f7495c4c58c0397f14a51be545599e94de57cc20bd138a88b29b557298',
      size: 182761917,
    },
  },
  stable: {
    site: `${SITE}/download/`,
    list: 'native/releases.json',
    file: 'Tuturuuu-macos-arm64',
    older: {
      version: '1.1.0',
      sha256:
        '5cfb4cd2e8b3d1e39ff4f71a5c6637c93d8db388ebef052d5da3ffe9ced5b562',
      size: 177693536,
    },
  },
};

const numbers = (version) => version.split('.').map(Number);
/** As the app compares them: number by number. */
export function isNewer(one, other) {
  const [a, b] = [numbers(one), numbers(other)];
  const at = a.findIndex((number, index) => number !== b[index]);
  return at !== -1 && a[at] > b[at];
}

/**
 * What people have before this Nightly: the newest offer before it that stands,
 * or else the newest one before it. Without a public history, `UPDATES` names it.
 */
export function olderIn(text, version) {
  const { schema, app, releases } = JSON.parse(text);
  if (
    schema !== 1 ||
    app !== 'com.tuturuuu.desktop.nightly' ||
    !Array.isArray(releases)
  )
    throw new Error('The public history is unclear');
  const before = releases
    .filter((one) => isNewer(version, one.version))
    .sort((a, b) => b.build - a.build);
  const one = before.find(({ withdrawn }) => !withdrawn) ?? before[0];
  if (!one) return UPDATES.nightly.older;
  const { version: older, zip } = one;
  if (
    !/^1\.1\.\d{8}$/u.test(older) ||
    !SUM.test(zip?.sha256 ?? '') ||
    !Number.isSafeInteger(zip.size) ||
    zip.size <= 0
  )
    throw new Error('The version before is unclear');
  return { version: older, sha256: zip.sha256, size: zip.size };
}

/** The address and the size of the one version in the list, or an error. */
export function offerIn(
  text,
  name,
  { version, zip, older = UPDATES[name].older }
) {
  const { site, file } = UPDATES[name];
  if (!/^\d+\.\d+\.\d+$/u.test(version) || !SUM.test(zip))
    throw new Error('No version or no checksum was named');
  if (!isNewer(version, older.version))
    throw new Error('This version is not newer than the installed one');
  const { currentRelease, releases } = JSON.parse(text);
  const [only, ...more] = releases ?? [];
  const to = only?.updateTo;
  const isIt =
    currentRelease === version &&
    more.length === 0 &&
    only?.version === version &&
    to?.version === version &&
    to.url === `${site}${version}/${file}.zip` &&
    to.sha256 === zip &&
    Number.isSafeInteger(to.size) &&
    to.size > 0;
  if (!isIt) throw new Error('The public list offers something else');
  return { url: to.url, size: to.size };
}

async function get(url, mayMiss = false) {
  const answer = await fetch(url, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(240_000),
  });
  if (mayMiss && answer.status === 404) return null;
  if (answer.status !== 200) throw new Error(`${url}: ${answer.status}`);
  return Buffer.from(await answer.arrayBuffer());
}
async function save(url, path, sum, size) {
  const bytes = await get(url);
  if (size !== undefined && bytes.length !== size)
    throw new Error(`${url} has another size`);
  if (createHash('sha256').update(bytes).digest('hex') !== sum)
    throw new Error(`${url} is another file`);
  writeFileSync(path, bytes, { flag: 'wx' });
  console.log(`PASS ${url}`);
}

async function main() {
  const E = process.env;
  const { CHECK_APP: name, CHECK_VERSION: version } = E;
  if (!Object.hasOwn(UPDATES, name ?? '')) throw new Error('Another app');
  if (!SUM.test(E.DMG_SHA256 ?? '')) throw new Error('No checksum');
  const { site, list, file } = UPDATES[name];
  const text = (await get(site + list)).toString('utf8');
  const history =
    name === 'nightly' ? await get(`${site}history.json`, true) : null;
  const older = history
    ? olderIn(history.toString('utf8'), version)
    : UPDATES[name].older;
  const named = { version, zip: E.ZIP_SHA256 ?? '', older };
  const offer = offerIn(text, name, named);
  console.log(`PASS ${site}${list} offers ${version} alone`);
  const at = (one) => join(E.RUNNER_TEMP, one);
  await Promise.all([
    save(
      `${site}${older.version}/${file}.zip`,
      at('older.zip'),
      older.sha256,
      older.size
    ),
    save(offer.url, at('newer.zip'), E.ZIP_SHA256, offer.size),
    save(`${site}${version}/${file}.dmg`, at('newer.dmg'), E.DMG_SHA256),
  ]);
  appendFileSync(
    E.GITHUB_ENV,
    `OLDER_ZIP=${at('older.zip')}\nOLDER_SHA256=${older.sha256}\nCHECK_ZIP=${at('newer.zip')}\n`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
