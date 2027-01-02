import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
  const { en, vi } = read('sign-in.json') ?? {};
  if (!en || !vi) throw new Error('The sign-in form is missing.');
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

const DEV = 'com.tuturuuu.desktop.dev';

/**
 * Some pages may be in Tuturuuu (Dev) alone. This looks at what was built: the
 * list of its pages, and the version that its code takes itself for.
 */
export async function onlyDevThere(app, id) {
  if (id === DEV) return;
  const load = (path) =>
    import(pathToFileURL(join(app, 'dist/shared', path)).href);
  const { CHANNEL } = await load('news/entries.js');
  if (CHANNEL === 'dev') throw new Error(`${id} may not be built as Dev.`);
  const { ONLY_IN_DEV } = await load('apps/only-in-dev.js');
  const pages = JSON.parse(
    readFileSync(join(app, 'dist/pages/apps.json'), 'utf8')
  );
  const early = pages.filter((page) => ONLY_IN_DEV.includes(page));
  if (early.length)
    throw new Error(`Only Tuturuuu (Dev) may have these: ${early.join()}`);
}

/** The packager calls this before anything else. */
export default async function beforePack({ packager }) {
  pagesThere(join(packager.projectDir, 'dist/pages'));
  licencesThere(packager.projectDir);
  await onlyDevThere(packager.projectDir, packager.config.appId);
}
