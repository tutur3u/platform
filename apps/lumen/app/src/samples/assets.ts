import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLE_ASSETS } from './types';

/** The packs as files of the interface, so every kind of Lumen carries them without a list of its own. */
export function sampleAssets() {
  const folder = join(import.meta.dir, 'packs');
  return Object.fromEntries(readdirSync(folder).filter((name) => /^(manifest\.json|[a-z-]+\.zip)$/.test(name))
    .map((name) => [SAMPLE_ASSETS + name, { body: Bun.file(join(folder, name)), type: name.endsWith('.zip') ? 'application/zip' : 'application/json' }]));
}
