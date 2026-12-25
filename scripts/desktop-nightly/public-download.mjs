// Usage: public-download.mjs STAGE VERSION IMAGE_SHA256 ZIP_SHA256 NEW_FOLDER
// Downloads the public app and lays it out as a release folder for verify.mjs.
// The sums come from the release that was allowed, never from its address.
// STAGE is `feed` while only installed copies are offered this version, and
// `latest` once everybody is.
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { APP, DESKTOP, FILES } from '../lumen-packs/desktop.mjs';
import {
  CHECKSUMS,
  checksums,
  DISK_IMAGE,
  describeFile,
  FEED,
  UPDATE,
} from './release-files.mjs';

const ADDRESS = `https://tuturuuu.com${DESKTOP}`;

/** Fails unless latest.json names exactly the version and files expected. */
export function assertLatest(latest, version, sums) {
  if (latest.version !== version)
    throw new Error('latest.json names another version, or none');
  if (latest.name !== APP.name || latest.app !== APP.id)
    throw new Error('latest.json names another app');
  for (const [kind, { name }] of Object.entries(FILES)) {
    const file = latest.files?.[kind];
    if (file?.name !== name || file.sha256 !== sums[kind])
      throw new Error(`latest.json describes another ${kind}`);
    if (!Number.isSafeInteger(file.size) || file.size < 1)
      throw new Error(`latest.json has no size for the ${kind}`);
  }
}

/** Fails unless installed copies are led to exactly this zip. */
export function assertFeed({ currentRelease, releases }, version, sum) {
  const update = releases?.[0]?.updateTo;
  if (
    currentRelease !== version ||
    releases?.length !== 1 ||
    update?.version !== version ||
    update.url !== `${ADDRESS}${version}/${FILES.zip.name}` ||
    update.sha256 !== sum
  )
    throw new Error('The list of updates names another version or zip');
}

/** A redirect counts as a failure: Lumen's upgrade refuses one too. */
async function get(path, send) {
  const response = await send(`${ADDRESS}${path}`, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(900_000),
  });
  if (response.status !== 200)
    throw new Error(`${path} answers ${response.status}`);
  return response;
}

export async function fetchPublic(
  { stage, version, sums, folder },
  send = fetch
) {
  if (stage !== 'feed' && stage !== 'latest')
    throw new Error('The stage is feed or latest');
  const latest = await (await get('latest.json', send)).json();
  if (stage === 'latest') assertLatest(latest, version, sums);
  else if (latest.version === version)
    throw new Error('Everybody is offered this version already');
  const feed = await (await get('latest/releases.json', send)).text();
  assertFeed(JSON.parse(feed), version, sums.zip);

  await mkdir(folder);
  const built = { image: DISK_IMAGE, zip: UPDATE };
  for (const [kind, { name }] of Object.entries(FILES))
    for (const at of stage === 'latest' ? [version, 'latest'] : [version]) {
      // The second one replaces the first, so both addresses are checked.
      const path = join(folder, built[kind]);
      const { body } = await get(`${at}/${name}`, send);
      await pipeline(Readable.fromWeb(body), createWriteStream(path));
      const { sha256, size } = await describeFile(path);
      if (
        sha256 !== sums[kind] ||
        (stage === 'latest' && size !== latest.files[kind].size)
      )
        throw new Error(`${at}/${name} is another file`);
    }
  await writeFile(join(folder, FEED), feed);
  await writeFile(join(folder, CHECKSUMS), await checksums(folder));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [stage, version, image, zip, folder, ...rest] = process.argv.slice(2);
  if (!folder || rest.length)
    throw new Error('A stage, version, two sums and a folder are required');
  const sums = { image, zip };
  await fetchPublic({ stage, version, sums, folder: resolve(folder) });
  console.log('PASS the public files are the ones that were allowed');
}
