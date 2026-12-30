// Usage: make.mjs SOURCE FOLDER
// Copies the reviewed commit at SOURCE into the new FOLDER and makes it
// Tuturuuu (Dev). It runs in the job without credentials. The job that signs
// trusts nothing here: it reads the finished app itself, see audit.mjs.
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pagePattern, sharedInputs } from '../desktop-canary/prepare.mjs';
import { DATA_NAME, IDENTIFIER, PRODUCT, requestFrom } from './contract.mjs';
import { engine } from './engine-pin.mjs';

const APP = 'apps/desktop/app';
const NAMES = [
  ['com.tuturuuu.desktop.nightly', IDENTIFIER],
  // A link's scheme may be written in other letters.
  ['COM.Tuturuuu.Desktop.Nightly', IDENTIFIER.toUpperCase()],
  ['Tuturuuu (Nightly)', PRODUCT],
  ['Tuturuuu(Nightly)', PRODUCT.replaceAll(' ', '')],
  ["'Tuturuuu Nightly'", `'${DATA_NAME}'`],
  // Where a start with a switch keeps its things: never another app's folder.
  ["'Tuturuuu Desktop Test'", `'${DATA_NAME} Test'`],
  ['TuturuuuDesktopNightly', 'TuturuuuDesktopDev'],
];

/** Each text on the left stands exactly once in its file. */
export const CHANGES = {
  'src/main/config.ts': [
    [
      'export const UPDATE_FEED_URL: string | null =\n  `${UPDATE_RELEASES_URL}latest/releases.json`;',
      'export const UPDATE_FEED_URL: string | null = null;',
    ],
    [
      'export const LUMEN_WINDOW: boolean = false;',
      'export const LUMEN_WINDOW: boolean = true;',
    ],
  ],
  'src/shared/news/entries.ts': [
    [
      "export const CHANNEL: Channel = 'nightly';",
      "export const CHANNEL: Channel = 'dev';",
    ],
  ],
  // The engine asks the Keychain for nothing. Its signature is checked by the
  // same rule as in every other app: Developer ID, our team and its own name.
  'src/main/lumen-start.ts': [
    ['    keychain: isPackaged,', '    keychain: false,'],
  ],
  'src/main/main.ts': [
    ["'./no-dev.ts'", "'./dev/planner.ts'"],
    ["'./no-val.ts'", "'./val/account.ts'"],
    // Links on this Mac keep opening the app that they opened before.
    [
      '  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);\n',
      '',
    ],
  ],
  // Without its own window for a key, as `val` has none in Dev.
  'packaging/electron-builder.json': [
    ['"!dist/main/dev/**"', '"!dist/main/no-dev.js"'],
    ['"!dist/main/val/**"', '"!dist/main/no-val.js"'],
    [
      '"!assets/app-icons/!(nightly|plain)/**"',
      '"!assets/app-icons/!(plain)/**"',
    ],
  ],
};

export function changeOnce(text, [from, to], file) {
  if (text.split(from).length !== 2)
    throw new Error(`Not exactly once in ${file}: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
}

export const withNames = (text) =>
  NAMES.reduce((all, [from, to]) => all.replaceAll(from, to), text);

const textFiles = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && /\.(?:ts|cts|mjs|json)$/u.test(entry.name)
    )
    .map((entry) => join(entry.parentPath, entry.name));

function copySource(from, folder) {
  const copy = (path) =>
    cpSync(join(from, path), join(folder, path), {
      recursive: true,
      force: false,
      errorOnExist: true,
      // Of the folders named release, only the app's own holds build output.
      filter: (file) =>
        !['node_modules', 'dist', '.git'].includes(basename(file)) &&
        file !== join(from, APP, 'release'),
    });
  copy(APP);
  for (const file of sharedInputs) copy(file);
  for (const page of globSync(pagePattern, { cwd: from })) copy(page);
}

/** What "What's new" tells. The records of earlier builds stand in history/. */
async function writeNews(from, folder, build) {
  const scripts = join(from, 'scripts/desktop-canary');
  const { writeNews: write } = await import(
    pathToFileURL(join(scripts, 'template/desktop-canary/news.mjs')).href
  );
  const own = join(import.meta.dirname, 'history');
  const hasEarlier = readdirSync(own, { withFileTypes: true }).some(
    (entry) =>
      entry.isDirectory() && existsSync(join(own, entry.name, 'build.json'))
  );
  const { version } = JSON.parse(
    readFileSync(join(folder, APP, 'package.json'), 'utf8')
  );
  await write(folder, own, {
    version,
    number: Number(build),
    at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
    ...(hasEarlier ? {} : { first: true }),
    base: { channel: 'canary', builds: join(scripts, 'history') },
  });
}

export async function make(from, folder, { source, build }) {
  const app = join(folder, APP);
  mkdirSync(folder, { mode: 0o700 });
  copySource(from, folder);
  if (existsSync(join(app, 'engine/lumen')))
    throw new Error('The engine comes only from the protected job');

  for (const [file, changes] of Object.entries(CHANGES)) {
    const path = join(app, file);
    let text = readFileSync(path, 'utf8');
    for (const change of changes) text = changeOnce(text, change, file);
    writeFileSync(path, text);
  }
  for (const path of [
    ...textFiles(join(app, 'src')),
    join(app, 'packaging/electron-builder.json'),
    join(app, 'package.json'),
  ]) {
    const before = readFileSync(path, 'utf8');
    const text = withNames(before);
    if (text !== before) writeFileSync(path, text);
  }

  const about = join(app, 'src/shared/build.ts');
  writeFileSync(
    about,
    changeOnce(
      readFileSync(about, 'utf8'),
      [
        'export const SOURCE: Source = { commit: null, engine: null, format: null };',
        `export const SOURCE: Source = ${JSON.stringify({ commit: source, engine: engine.commit, format: Number(engine.lumenFormat) })};`,
      ],
      'build.ts'
    )
  );
  const builder = join(app, 'packaging/electron-builder.json');
  const config = JSON.parse(readFileSync(builder, 'utf8'));
  if (config.appId !== IDENTIFIER || config.mac.identity !== null)
    throw new Error('This would be another app, or a signed one');
  Object.assign(config.mac.extendInfo, {
    TuturuuuBuild: build,
    TuturuuuLocalDev: true,
    LumenDataFormat: engine.lumenFormat,
  });
  writeFileSync(builder, `${JSON.stringify(config, null, 2)}\n`);
  await writeNews(from, folder, build);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [from, to, ...rest] = process.argv.slice(2);
  if (!to || rest.length) throw new Error('Usage: make.mjs SOURCE FOLDER');
  const root = realpathSync(resolve(from));
  const folder = join(
    realpathSync(dirname(resolve(to))),
    basename(resolve(to))
  );
  if (folder === root || folder.startsWith(root + sep))
    throw new Error('Use a folder outside the checkout');
  await make(root, folder, requestFrom(process.env));
  console.log('PASS make');
}
