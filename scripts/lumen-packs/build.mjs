import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP_BUCKET } from './desktop.upload.mjs';
import { DOWNLOADS_BUCKET } from './downloads.upload.mjs';
import { BUCKET } from './upload.mjs';

/** A Worker's settings: one bucket, no other address, and no logs. */
const config = (
  name,
  binding,
  bucket,
  [mainModule, ...others],
  compatibilityFlags = []
) => ({
  name,
  compatibilityDate: '2026-09-28',
  compatibilityFlags,
  workersDev: false,
  previewUrls: false,
  observability: {
    enabled: false,
    logs: { enabled: false, invocationLogs: false },
    traces: { enabled: false },
  },
  limits: { cpuMs: 50 },
  env: { [binding]: { type: 'r2', name: bucket } },
  manifest: {
    type: 'complete',
    mainModule,
    modules: Object.fromEntries(
      [mainModule, ...others].map((module) => [module, { type: 'esm' }])
    ),
  },
});

const nightly = 'tuturuuu-desktop-nightly';
const canary = 'tuturuuu-desktop-canary';

export const workers = {
  packs: config('tuturuuu-lumen-packs', 'PACKS', BUCKET, [
    'worker.mjs',
    'files.mjs',
    'serve.mjs',
  ]),
  downloads: config('tuturuuu-lumen-downloads', 'DOWNLOADS', DOWNLOADS_BUCKET, [
    'downloads.worker.mjs',
    'downloads.mjs',
    'files.mjs',
    'serve.mjs',
  ]),
  nightly: config(nightly, 'NIGHTLY', nightly, [
    'nightly.worker.mjs',
    'publication-state.mjs',
    'nightly.mjs',
    'downloads.mjs',
    'files.mjs',
    'serve.mjs',
  ]),
  // It asks the website on its own address. Without the flag, that question would
  // go past the Workers that answer there.
  canary: config(
    canary,
    'CANARY',
    canary,
    [
      'canary.worker.mjs',
      'canary.mjs',
      'downloads.mjs',
      'files.mjs',
      'serve.mjs',
    ],
    ['global_fetch_strictly_public']
  ),
  desktop: config('tuturuuu-desktop-downloads', 'DESKTOP', DESKTOP_BUCKET, [
    'desktop.worker.mjs',
    'desktop.mjs',
    'downloads.mjs',
    'files.mjs',
    'serve.mjs',
  ]),
};

export const rootConfig = {
  settings: { accountId: 'e8912e2867beecc673d171907bf09649' },
  buildContext: { mode: 'production', isPreview: false },
};

/** Writes the files that `cf deploy --prebuilt` publishes to a new folder. */
export async function build(which, destination) {
  if (!Object.hasOwn(workers, which))
    throw new Error('Name packs, downloads, desktop, nightly or canary');
  const output = join(destination, '.cloudflare/output/v1');
  const worker = join(output, 'workers/default');
  await mkdir(destination);
  await mkdir(join(worker, 'bundle'), { recursive: true });
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(join(output, 'config.json'), json(rootConfig));
  await writeFile(join(worker, 'worker.config.json'), json(workers[which]));
  for (const name of Object.keys(workers[which].manifest.modules))
    await writeFile(
      join(worker, 'bundle', name),
      await readFile(new URL(name, import.meta.url))
    );
  return output;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [which, destination, ...rest] = process.argv.slice(2);
  if (!destination || rest.length)
    throw new Error(
      'Usage: build.mjs packs|downloads|desktop|nightly|canary <folder>'
    );
  console.log(await build(which, resolve(destination)));
}
