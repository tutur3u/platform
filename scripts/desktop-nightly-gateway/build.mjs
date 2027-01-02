// Usage: build.mjs test|nightly FOLDER
// Writes the files that `cf deploy --prebuilt` publishes to a new folder. It
// deploys nothing. The Worker has one bucket, no secret and an address of its own.
// `test` has another name and a bucket that nobody downloads from, for proof.mjs.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rootConfig } from '../lumen-packs/build.mjs';
import { NIGHTLY_BUCKET } from '../lumen-packs/nightly.upload.mjs';
import { PLACES } from './worker.mjs';

/** The names keep the folders, so that the imports stay as they are written. */
const MODULES = [
  'desktop-nightly-gateway/worker.mjs',
  'desktop-nightly-gateway/github-identity.mjs',
  'desktop-nightly-gateway/parts.mjs',
  'desktop-nightly-gateway/publication.mjs',
  'desktop-nightly-gateway/requests.mjs',
  'desktop-nightly-gateway/tools.mjs',
  'desktop-nightly-gateway/approved.mjs',
  'desktop-nightly-gateway/offers-end.mjs',
  'lumen-packs/publication-state.mjs',
];

export const BUCKETS = {
  nightly: NIGHTLY_BUCKET,
  test: `${NIGHTLY_BUCKET}-test`,
};

const NIGHTLY = { places: PLACES, buckets: BUCKETS, modules: MODULES };

/** The same for every gateway: one bucket, no secret, no preview address. */
export function settingsOf(place, { places, buckets, modules } = NIGHTLY) {
  if (!Object.hasOwn(buckets, place ?? '')) throw new Error('Which place?');
  const { audience, binding } = places[place];
  return {
    name: audience,
    compatibilityDate: '2026-09-28',
    compatibilityFlags: [],
    workersDev: true,
    previewUrls: false,
    // One line per request without a token, a key or an address.
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: false },
    },
    // Reading both files of up to 300 MB once takes seconds.
    limits: { cpuMs: 30_000 },
    // One small read each time. It pauses what nobody has confirmed.
    triggers: [{ type: 'scheduled', schedule: '*/5 * * * *' }],
    env: { [binding]: { type: 'r2', name: buckets[place] } },
    manifest: {
      type: 'complete',
      mainModule: modules[0],
      modules: Object.fromEntries(
        modules.map((name) => [name, { type: 'esm' }])
      ),
    },
  };
}

export async function writeWorker({ place, ...about }, destination) {
  const settings = settingsOf(place, about);
  const output = join(destination, '.cloudflare/output/v1');
  const folder = join(output, 'workers/default');
  await mkdir(destination);
  await mkdir(folder, { recursive: true });
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(join(output, 'config.json'), json(rootConfig));
  await writeFile(join(folder, 'worker.config.json'), json(settings));
  for (const name of about.modules) {
    const path = join(folder, 'bundle', name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      await readFile(new URL(`../${name}`, import.meta.url))
    );
  }
  return output;
}
export const build = (place, destination) =>
  writeWorker({ place, ...NIGHTLY }, destination);

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [place, destination, ...rest] = process.argv.slice(2);
  if (!destination || rest.length)
    throw new Error('Usage: build.mjs test|nightly FOLDER');
  console.log(await build(place, resolve(destination)));
}
