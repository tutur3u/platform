import { stableInput } from './stable-input.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ENGINE } from './contents.mjs';

/** The released engine of Lumen that belongs in this version of the app. */
const pinned = JSON.parse(
  readFileSync(stableInput('packaging/engine.json'), 'utf8')
);

export function engineAddress(name) {
  if (!/^\d+\.\d+\.\d+$/u.test(pinned.version))
    throw new Error('Unexpected version of the engine');
  if (!Object.hasOwn(pinned.sha256, name)) throw new Error('Unknown engine');
  return `https://github.com/tutur3u/platform/releases/download/lumen-v${pinned.version}/${name}`;
}

export function assertEngineBytes(bytes, name) {
  const found = createHash('sha256').update(bytes).digest('hex');
  if (!Object.hasOwn(pinned.sha256, name) || found !== pinned.sha256[name])
    throw new Error('This is not the pinned engine of Lumen');
}

/** Before signing, the app holds exactly the file that Lumen released. */
export async function assertEngine(app, name = 'lumen-darwin-arm64') {
  assertEngineBytes(await readFile(join(app, ENGINE)), name);
}
