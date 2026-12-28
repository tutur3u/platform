// Usage: own.mjs APP APP_ID
// Reads a finished app and compares its own names with those of Tuturuuu
// (Nightly): ID, link for the sign-in, data folder and keychain entry. Nothing
// of them may be shared, or one app would open the data of the other. It also
// has to bring its pages and its own icons. No app is opened.
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readInfo } from '../desktop-nightly/app-info.mjs';
import { archiveFiles } from '../desktop-nightly/contents.mjs';
import { fromArchive } from './archive.mjs';
import { APPS } from './rule.mjs';

/** Written out here, because `make.mjs` changes these names everywhere else. */
export const NIGHTLY = {
  id: 'com.tuturuuu.desktop.nightly',
  link: 'com.tuturuuu.desktop.nightly',
  data: 'Tuturuuu Nightly',
  /** Where a start with a switch keeps its things, also in the public app. */
  switched: 'Tuturuuu Desktop Test',
};
/** The folders and entries of our other apps, for the one with the switch. */
const OTHERS = ['Tuturuuu', 'Tuturuuu Desktop', NIGHTLY.data];

/** Electron names the keychain entry after the name that is set here. */
const USES = [
  'const name = dataName(app.isPackaged, isPlain);',
  // A start with a switch never reaches the folder of the person.
  'const isPlain = !app.isPackaged || isPlainStart(process);',
  'app.setName(name);',
  // Only the name that people see, once the entry has its own.
  'app.setName(PRODUCT_NAME);',
  "app.setPath('userData', join(app.getPath('appData'), name));",
];

/** The names that the finished app really uses. */
export function namesOf({ info, config, main, code }) {
  const named = (name) => {
    const found = [
      ...config.matchAll(
        new RegExp(`^(?:export )?const ${name} = '([^']*)';$`, 'gmu')
      ),
    ];
    if (found.length !== 1) throw new Error(`Not exactly one ${name}`);
    return found[0][1];
  };
  for (const text of [
    'if (!isPackaged)',
    'return isPlain ? DATA_NAME : SWITCHED_DATA_NAME;',
  ])
    if (config.split(text).length !== 2)
      throw new Error('The packed app takes its data folder from elsewhere');
  for (const text of USES)
    if (main.split(text).length !== 2)
      throw new Error(`Not exactly once in the app: ${text}`);
  // Nor may another place give the app one more name or folder.
  const all = code.join('\n');
  if (all.split('setName(').length !== 3)
    throw new Error('Another place gives the app a name');
  if (all.match(/setPath\(\s*['"`]userData['"`]/gu)?.length !== 1)
    throw new Error('Another place gives the app a data folder');
  const links = (info.CFBundleURLTypes ?? []).flatMap(
    ({ CFBundleURLSchemes }) => CFBundleURLSchemes ?? []
  );
  if (info.CFBundleIdentifier !== named('BUNDLE_ID'))
    throw new Error('The app and its code have different IDs');
  if (links.join() !== named('PROTOCOL_SCHEME'))
    throw new Error('The app and its code have different links');
  return {
    id: info.CFBundleIdentifier,
    link: links.join(),
    data: named('DATA_NAME'),
    switched: named('SWITCHED_DATA_NAME'),
  };
}

const plain = (name) => name.normalize('NFC').toLowerCase();

/** The app has exactly its own names, and none of those of the Nightly. */
export function assertOwn(id, app) {
  if (!Object.hasOwn(APPS, id)) throw new Error('This is another app');
  const names = namesOf(app);
  // macOS ignores capital letters in the name of a folder.
  for (const key of Object.keys(NIGHTLY))
    if (plain(names[key]) === plain(NIGHTLY[key]))
      throw new Error(`Shared with the Nightly: ${key}`);
  if (
    [names.data, ...OTHERS].some((one) => plain(names.switched) === plain(one))
  )
    throw new Error('A start with a switch reaches the folder of a person');
  const wanted = {
    ...{ id, link: id, data: APPS[id].data },
    switched: `${APPS[id].data} Test`,
  };
  for (const key of Object.keys(wanted))
    if (names[key] !== wanted[key]) throw new Error(`Another name: ${key}`);
  const icons = app.files
    .filter((path) => path.startsWith('assets/app-icons/'))
    .map((path) => path.split('/')[2]);
  // Those without a sign may come along, but never alone.
  if (
    !icons.includes('canary') ||
    icons.some((folder) => folder !== 'canary' && folder !== 'plain')
  )
    throw new Error('The icons are not those of Canary');
  for (const page of ['index.html', 'list.json', 'apps.json'])
    if (!app.files.includes(`dist/pages/${page}`))
      throw new Error(`The pages are missing: ${page}`);
  return names;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const app = resolve(process.argv[2]);
  const archive = join(app, 'Contents/Resources/app.asar');
  const read = (path) => fromArchive(archive, path).toString('utf8');
  const files = (await archiveFiles(archive)).map(({ path }) => path);
  const { data, switched } = assertOwn(process.argv[3], {
    info: readInfo(app),
    config: read('dist/main/config.js'),
    main: read('dist/main/main.js'),
    code: files
      .filter((path) => /^dist\/main\/.*\.c?js$/u.test(path))
      .map(read),
    files,
  });
  console.log(`Its own ID, link, data folder and keychain entry: ${data}`);
  console.log(`And of a start with a switch: ${switched}`);
}
