import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = 'apps/desktop/app/src/shared/build.ts';
const EMPTY =
  'export const SOURCE: Source = { commit: null, engine: null, format: null };\n';

/** Writes into the copy at `folder` what "About" says of its source. */
export function writeSource(folder, { commit = null, engine, format }) {
  if (commit !== null && !/^[a-f0-9]{40}$/u.test(commit))
    throw new Error("The commit of the app's source is not one");
  // Stable names the release of its engine. The other apps name its commit.
  if (
    typeof engine !== 'string' ||
    !/^(?:[a-f0-9]{40}|\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)$/u.test(engine)
  )
    throw new Error("The engine's commit or version is required");
  if (!Number.isSafeInteger(format) || format < 1)
    throw new Error("The format of the engine's data is required");
  const path = join(folder, FILE);
  const text = readFileSync(path, 'utf8');
  if (text.split(EMPTY).length !== 2)
    throw new Error('build.ts is not as it stands in the source');
  const made = `export const SOURCE: Source = ${JSON.stringify({ commit, engine, format }, null, 2)};\n`;
  writeFileSync(
    path,
    text.replace(EMPTY, () => made)
  );
}
