import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUCKET } from './upload.mjs';

export const WORKER = 'tuturuuu-lumen-packs';

/** The Worker's settings: one bucket, no other address, and no logs. */
export const workerConfig = {
  name: WORKER,
  compatibilityDate: '2026-09-28',
  compatibilityFlags: [],
  workersDev: false,
  previewUrls: false,
  observability: {
    enabled: false,
    logs: { enabled: false, invocationLogs: false },
    traces: { enabled: false },
  },
  limits: { cpuMs: 50 },
  env: { PACKS: { type: 'r2', name: BUCKET } },
  manifest: {
    type: 'complete',
    mainModule: 'worker.mjs',
    modules: { 'worker.mjs': { type: 'esm' }, 'files.mjs': { type: 'esm' } },
  },
};

export const rootConfig = {
  settings: { accountId: 'e8912e2867beecc673d171907bf09649' },
  buildContext: { mode: 'production', isPreview: false },
};

/** Writes the files that `cf deploy --prebuilt` publishes to a new folder. */
export async function build(destination) {
  const output = join(destination, '.cloudflare/output/v1');
  const worker = join(output, 'workers/default');
  await mkdir(destination);
  await mkdir(join(worker, 'bundle'), { recursive: true });
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(join(output, 'config.json'), json(rootConfig));
  await writeFile(join(worker, 'worker.config.json'), json(workerConfig));
  for (const name of Object.keys(workerConfig.manifest.modules))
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
  if (process.argv.length !== 3) throw new Error('Usage: build.mjs <folder>');
  console.log(await build(resolve(process.argv[2])));
}
