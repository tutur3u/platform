import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { programsIn } from '../packaging/programs.mjs';
import { isListed } from '../src/shared/apps/apart';
import { ownFonts } from './fonts';
import { notices } from './release/notices';
import { signInForms } from './sign-in';
import { compileAssets } from './src/server/assets';
import { APP_PAGES } from './src/ui/app/pages';
import { ADDED, filesOf } from './src/ui/app/settings/news-added';

/**
 * Writes the pages as plain files into the app, so nothing is compiled on the
 * person's computer. `list.json` names every file with its type, and the app
 * answers from that list only.
 */
const HERE = import.meta.dir;
const OUT = resolve(HERE, '../dist/pages');

/**
 * The engine's own work. The pages share types with it, and a type leaves
 * nothing behind. Code from here would run in a page.
 */
const ENGINE_ONLY =
  /^src\/(?:(?:db|server|audit)\/|secrets\/(?:background-keys|key-reads)|learning\/|(?:.*\/)?service\.ts$)/;

// Every page is kept apart from the others in one of two ways, by choice.
const unlisted = APP_PAGES.map(({ app }) => app).filter(
  (app) => !isListed(app)
);
if (unlisted.length)
  throw new Error(`No list says what these pages reach: ${unlisted.join()}`);

// The folder of this build, also where the packages really lie. No file may name it.
const places = [HERE, realpathSync(join(HERE, 'node_modules'))];

const files: string[] = [];
const assets = await compileAssets(true, (seen) => files.push(...seen));
const own = files.map((file) =>
  relative(HERE, resolve(file)).replaceAll('\\', '/')
);
if (!own.includes('src/ui/main.tsx'))
  throw new Error('The build no longer names its files');
const wrong = own.filter((file) => ENGINE_ONLY.test(file));
if (wrong.length)
  throw new Error(`Code of the engine is in the pages:\n${wrong.join('\n')}`);

if (!(await ownFonts(assets)))
  throw new Error('The fonts of the pages are missing');

// A script, because the pages may load those and fetch nothing.
const licences = notices({
  files,
  style: join(HERE, 'src/ui/styles.css'),
  programs: programsIn(resolve(HERE, '..')),
});
assets['/assets/licences.js'] = {
  body: `export default ${JSON.stringify(licences)};\n`,
  type: 'text/javascript; charset=utf-8',
};

// The pictures of "What's new": `news.mjs` puts those of a build into `news`,
// and `news-added.ts` names the others.
for (const news of [join(HERE, 'news'), join(HERE, 'news-added')])
  for (const file of existsSync(news) ? readdirSync(news) : [])
    if (/^[a-z0-9-]+\.webp$/.test(file)) {
      if (assets[`/news/${file}`])
        throw new Error(`Two pictures have the same name: ${file}`);
      assets[`/news/${file}`] = {
        body: Bun.file(join(news, file)),
        type: 'image/webp',
      };
    }
const missing = ADDED.flatMap(filesOf).filter(
  ({ file }) => !assets[`/news/${file}`]
);
if (missing.length)
  throw new Error(
    `Added pictures are missing: ${missing.map(({ file }) => file).join()}`
  );

rmSync(OUT, { recursive: true, force: true });
const list: Record<string, { file: string; type: string }> = {};
for (const [path, { body, type }] of Object.entries(assets).sort(([a], [b]) =>
  a < b ? -1 : 1
)) {
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!/^(?:[\w-]+\/)*[\w.-]+$/.test(file) || file.includes('..'))
    throw new Error(`Not a name for a file: ${path}`);
  const bytes = Buffer.from(await new Response(body).arrayBuffer());
  if (places.some((place) => bytes.includes(place)))
    throw new Error(`The folder of this build is in ${file}`);
  mkdirSync(dirname(join(OUT, file)), { recursive: true });
  await Bun.write(join(OUT, file), bytes);
  list[path] = { file, type };
}
// The window asks here which apps have a page of their own.
await Bun.write(
  join(OUT, 'apps.json'),
  `${JSON.stringify(APP_PAGES.map(({ app }) => app))}\n`
);
// No page of ours, so the list doesn't name it. The window opens it by itself.
const forms = JSON.stringify(await signInForms());
if (places.some((place) => forms.includes(place)))
  throw new Error('The folder of this build is in the sign-in form');
await Bun.write(join(OUT, 'sign-in.json'), `${forms}\n`);
await Bun.write(join(OUT, 'list.json'), `${JSON.stringify(list, null, 1)}\n`);
console.log(`${Object.keys(list).length} files of the pages in ${OUT}`);
