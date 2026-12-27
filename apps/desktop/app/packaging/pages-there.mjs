import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { programsIn } from './programs.mjs';

/**
 * An app without its own pages would look fine and have no Settings, so it is
 * never packed. `pages/build.ts` writes the lists and every file they name.
 */
export function pagesThere(folder) {
  const read = (name) => {
    try {
      return JSON.parse(readFileSync(join(folder, name), 'utf8'));
    } catch {
      throw new Error(
        `The app's own pages are missing (${name}). Run "bun run build:pages".`
      );
    }
  };
  if (!Array.isArray(read('apps.json')))
    throw new Error("The app's own pages are missing (apps.json).");
  const list = read('list.json');
  if (!list?.['/']) throw new Error("The app's own pages have no first page.");
  for (const { file } of Object.values(list))
    if (!existsSync(join(folder, file)))
      throw new Error(`A file of the app's own pages is missing: ${file}`);
}

/** Every program in the app stands in the list of licences that it shows. */
export function licencesThere(app) {
  const path = join(app, 'dist/pages/assets/licences.js');
  const [, text = '""'] = existsSync(path)
    ? (/^export default (".*");\n$/s.exec(readFileSync(path, 'utf8')) ?? [])
    : [];
  const lines = JSON.parse(text).split('\n');
  for (const { line } of programsIn(app))
    if (!lines.includes(line))
      throw new Error(
        `The list of licences lacks this: ${line}. Run "bun run build:pages" once every program is in place.`
      );
}

/** The packager calls this before anything else. */
export default function beforePack({ packager }) {
  pagesThere(join(packager.projectDir, 'dist/pages'));
  licencesThere(packager.projectDir);
}
