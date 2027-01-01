// Select the installed baseline from the offer, using the same fixed ZIP in
// the listing and updater feed. A missing offer is distinct from no history.
import { createWriteStream } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { ZIP, NIGHTLY } from '../lumen-packs/nightly.mjs';
import { describeFile } from '../desktop-nightly/release-files.mjs';

const address = 'https://tuturuuu.com' + NIGHTLY;
const app = 'com.tuturuuu.desktop.nightly';
const sum = /^[a-f0-9]{64}$/u;
const version = /^1\.1\.\d{8}$/u;

// The pinned manual replacement fixture is only used before the public
// history import. Its identity and hash match the reviewed manual workflow.
const legacyFixture = {
  path: '1.1.26123103/' + ZIP,
  name: ZIP,
  sha256: 'e10af6f7495c4c58c0397f14a51be545599e94de57cc20bd138a88b29b557298',
  size: 182761917,
};

const get = (send, path, timeout = 30_000) =>
  send(address + path, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });

export async function previousOffer(send = fetch) {
  const [latest, feed] = await Promise.all([
    get(send, 'latest.json'),
    get(send, 'latest/releases.json'),
  ]);
  if (latest.status === 404 && feed.status === 404) {
    const history = await get(send, 'history.json');
    if (history.status === 404) return { ...legacyFixture };
    if (history.ok) {
      const {
        schema,
        app: identity,
        releases,
        complete,
      } = await history.json();
      if (schema === 1 && identity === app && Array.isArray(releases)) {
        if (!releases.length && complete === true) return null;
        const prior =
          releases.find(({ withdrawn }) => !withdrawn) ?? releases[0];
        const file = prior?.zip;
        if (
          version.test(prior?.version ?? '') &&
          prior.build === Number(prior.version.split('.')[2]) &&
          /^[a-f0-9]{40}$/u.test(prior.source ?? '') &&
          file?.name === ZIP &&
          sum.test(file.sha256) &&
          Number.isSafeInteger(file.size) &&
          file.size > 0 &&
          file.size <= 300_000_000
        )
          return { path: prior.version + '/' + ZIP, ...file };
      }
    }
    throw new Error('Previous Nightly offer is unknown');
  }
  if (!latest.ok || !feed.ok)
    throw new Error('Previous Nightly pointers are incomplete');
  const listing = await latest.json();
  const updater = await feed.json();
  const file = listing.files?.zip;
  const release = updater.releases?.[0]?.updateTo;
  if (
    listing.app !== app ||
    !version.test(listing.version) ||
    Number(listing.version.split('.')[2]) !== listing.build ||
    updater.currentRelease !== listing.version ||
    updater.releases.length !== 1 ||
    release?.version !== listing.version ||
    release.url !== address + listing.version + '/' + ZIP ||
    file?.name !== ZIP ||
    release.sha256 !== file.sha256 ||
    !sum.test(file.sha256) ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    file.size > 300_000_000 ||
    release.size !== file.size
  )
    throw new Error('Previous Nightly offer differs between pointers');
  return { path: listing.version + '/' + ZIP, ...file };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const offer = await previousOffer();
  if (offer) {
    const target = join(process.env.RUNNER_TEMP, 'older.zip');
    const response = await get(fetch, offer.path, 300_000);
    if (
      !response.ok ||
      response.headers.get('Content-Length') !== String(offer.size)
    )
      throw new Error('Previous Nightly ZIP unavailable');
    await pipeline(response.body, createWriteStream(target, { flags: 'wx' }));
    const read = await describeFile(target);
    if (read.sha256 !== offer.sha256 || read.size !== offer.size)
      throw new Error('Previous Nightly ZIP differs from the offer');
    await appendFile(
      process.env.GITHUB_ENV,
      `OLDER_ZIP=${target}\nOLDER_SHA256=${read.sha256}\n`
    );
  } else {
    await appendFile(process.env.GITHUB_ENV, 'NO_PREVIOUS_NIGHTLY=true\n');
  }
}
