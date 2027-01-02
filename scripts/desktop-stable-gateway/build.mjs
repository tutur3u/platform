// Usage: build.mjs test|stable FOLDER
// Writes the files that `cf deploy --prebuilt` publishes to a new folder. It
// deploys nothing. The Worker has one bucket, no secret and an address of its own.
// `test` has another name and a bucket that nobody downloads from, for proof.mjs.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeWorker } from '../desktop-nightly-gateway/build.mjs';
import { PLACES } from './worker.mjs';

/** The names keep the folders, so that the imports stay as they are written. */
const MODULES = [
  'desktop-stable-gateway/worker.mjs',
  'desktop-stable-gateway/approved.mjs',
  'desktop-stable-gateway/publication.mjs',
  'desktop-nightly-gateway/github-identity.mjs',
  'desktop-nightly-gateway/parts.mjs',
  'desktop-nightly-gateway/requests.mjs',
  'desktop-nightly-gateway/tools.mjs',
];

export const BUCKETS = {
  stable: 'tuturuuu-desktop-downloads',
  test: 'tuturuuu-desktop-downloads-test',
};

export const build = (place, destination) =>
  writeWorker(
    { place, places: PLACES, buckets: BUCKETS, modules: MODULES },
    destination
  );

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [place, destination, ...rest] = process.argv.slice(2);
  if (!destination || rest.length)
    throw new Error('Usage: build.mjs test|stable FOLDER');
  console.log(await build(place, resolve(destination)));
}
