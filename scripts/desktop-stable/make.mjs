// Usage: make.mjs SOURCE FOLDER
// Copies the app of the checkout SOURCE to the new FOLDER and turns it into
// Tuturuuu, the app for everybody. The version and the build come from the
// request and are written into the copy only. Nothing is signed here, and Lumen's
// engine is not in it: the signing job adds that.
import {
  constants,
  copyFileSync,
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
import { newsOf } from '../desktop-canary/template/desktop-canary/news.mjs';
import { assertPages } from '../desktop-canary/template/desktop-canary/pages.mjs';
import { writeSource } from '../desktop-canary/template/desktop-canary/source.mjs';
import { APP_TREE, assertAppTree, assertSource } from './release-source.mjs';
import { APP_TREE as EARLIER_TREE } from './source-pin.mjs';
import { newsFor } from './changes.mjs';
import { buildFor, LISTS, PUBLIC, requestFrom } from './contract.mjs';
import { engine } from './engine.mjs';
import { engine as earlier } from './engine-pin.mjs';
import { assertReady } from './launch-guard.mjs';
import { treeOf } from './app-tree.mjs';
import { startupFixtures } from './startup-fixtures.mjs';
import { assertOff, assertSafeguards } from './safeguards.mjs';

const APP = 'apps/desktop/app';
const TEST_RELEASES =
  'https://github.com/tutur3u/platform/releases/download/desktop-preview-';

/** Where the names stand: the app, its tests and its packaging. */
const PLACES = [
  `${APP}/src`,
  `${APP}/test`,
  `${APP}/packaging/electron-builder.json`,
  `${APP}/package.json`,
];
const NAMES = [
  ['com.tuturuuu.desktop.nightly', PUBLIC.id],
  // A link's scheme may be written in other letters.
  ['COM.Tuturuuu.Desktop.Nightly', PUBLIC.id.toUpperCase()],
  ['Tuturuuu (Nightly)', PUBLIC.product],
  ['Tuturuuu(Nightly)', PUBLIC.product],
  ["'Tuturuuu Nightly'", `'${PUBLIC.data}'`],
  // Where a start with a switch keeps its things: never another app's folder.
  ["'Tuturuuu Desktop Test'", "'Tuturuuu Public Test'"],
  ['TuturuuuDesktopNightly', PUBLIC.browser],
  ["channel: 'nightly'", "channel: 'stable'"],
  [TEST_RELEASES, PUBLIC.releases],
];

/** Each text on the left stands exactly once in its file. */
const IDENTITY = {
  [`${APP}/src/main/main.ts`]: [
    [
      "if (!app.commandLine.hasSwitch('user-data-dir'))\n",
      "if (app.isPackaged || !app.commandLine.hasSwitch('user-data-dir'))\n",
    ],
  ],
  // Version 1.0 reads another list, which never names this version.
  [`${APP}/src/main/config.ts`]: [
    [
      `  \`\${UPDATE_RELEASES_URL}${LISTS.older}\`;\n`,
      `  \`\${UPDATE_RELEASES_URL}${LISTS.release}\`;\n`,
    ],
  ],
  // This app has one icon, as version 1.0 has, so it packs no others.
  [`${APP}/packaging/electron-builder.json`]: [
    ['"!assets/app-icons/!(nightly|plain)/**"', '"!assets/app-icons/**"'],
  ],
  // The names change in tests too, and this line is about the other version.
  [`${APP}/test/look.test.ts`]: [
    [
      "  assert.equal(editionOf('Tuturuuu (Nightly)'), 'nightly');\n",
      "  assert.equal(editionOf(['Tuturuuu', '(Nightly)'].join(' ')), 'nightly');\n",
    ],
  ],
};

function filesAt(path) {
  if (!/\.[a-z]+$/u.test(path))
    return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
      filesAt(join(path, entry.name))
    );
  return /\.(?:ts|cts|mjs|json|txt)$/u.test(path) ? [path] : [];
}

export function changeOnce(text, [from, to], file) {
  if (text.split(from).length !== 2)
    throw new Error(`Not exactly once in ${file}: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
}

/** Copies what the app and its tests read. The checkout stays as it is. */
export function copySource(source, destination) {
  const root = realpathSync(source);
  const folder = join(
    realpathSync(dirname(resolve(destination))),
    basename(resolve(destination))
  );
  if (folder === root || folder.startsWith(root + sep))
    throw new Error('Use a new folder outside the checkout');
  mkdirSync(folder, { mode: 0o700 });
  const pages = globSync(pagePattern, { cwd: root });
  for (const path of [APP, ...sharedInputs, ...pages])
    cpSync(join(root, path), join(folder, path), {
      recursive: true,
      // Macs share the blocks of both until one of them changes.
      mode: constants.COPYFILE_FICLONE,
      force: false,
      errorOnExist: true,
      filter: (file) =>
        !['node_modules', 'dist', '.git'].includes(basename(file)),
    });
  return folder;
}

/** The formats of the planner that this source can open, as its app says it. */
export async function formatsOf(folder) {
  const place = join(folder, APP, 'src/main/this-mac');
  const written = readFileSync(join(place, 'database.ts'), 'utf8')
    .split('\n')
    .filter((line) => /\bFORMAT\s*=/u.test(line));
  const { FORMATS } = await import(
    pathToFileURL(join(place, 'formats.ts')).href
  );
  if (
    written.join() !== 'export const FORMAT = Math.max(...FORMATS);' ||
    !Array.isArray(FORMATS) ||
    !FORMATS.includes(1) ||
    new Set(FORMATS).size !== FORMATS.length ||
    !FORMATS.every((one) => Number.isSafeInteger(one) && one > 0)
  )
    throw new Error('The source does not say which formats it can open');
  return [...FORMATS].sort((a, b) => a - b).join(' ');
}

/** The names that the changed source has, whatever stood there before. */
function assertNames(folder) {
  const read = (file) => readFileSync(join(folder, APP, file), 'utf8');
  const builder = JSON.parse(read('packaging/electron-builder.json'));
  const config = read('src/main/config.ts');
  const named = (name) =>
    config.match(
      new RegExp(`^export const ${name} =\\s+'([^']*)';$`, 'mu')
    )?.[1];
  const found = [
    builder.appId,
    builder.protocols.flatMap(({ schemes }) => schemes).join(),
    named('BUNDLE_ID'),
    named('PROTOCOL_SCHEME'),
    builder.productName,
    JSON.parse(read('package.json')).productName,
    named('PRODUCT_NAME'),
    named('DATA_NAME'),
    named('UPDATE_RELEASES_URL'),
  ];
  const wanted = [
    ...Array(4).fill(PUBLIC.id),
    ...Array(3).fill(PUBLIC.product),
    PUBLIC.data,
    PUBLIC.releases,
  ];
  if (found.join('|') !== wanted.join('|'))
    throw new Error('The changed source has other names');
  const left = PLACES.flatMap((place) => filesAt(join(folder, place))).filter(
    (path) =>
      /desktop\.nightly|Tuturuuu ?\(Nightly\)|desktop-preview-/iu.test(
        readFileSync(path, 'utf8')
      )
  );
  if (left.length)
    throw new Error(`The name of the test app is left in ${left.join()}`);
}

/** The page "What's new" tells only what is true for this app. */
async function writeChanges(folder, { own, kept }) {
  const path = join(folder, APP, 'src/shared/news/changes.ts');
  const { CHANGES: all } = await import(pathToFileURL(path).href);
  const lines = kept.map((id) => {
    const change = all.find((one) => one.id === id);
    if (!change || change.channels)
      throw new Error(`This is no change of every app: ${id}`);
    // Without a picture there is no card.
    const { headline, picture, shows, ...line } = change;
    return line;
  });
  writeFileSync(
    path,
    `import type { Change } from './entries.ts';\n\nexport const CHANGES: readonly Change[] = ${JSON.stringify([...own, ...lines], null, 2)};\n`
  );
}

/** Changes the files in `folder`. Anything unexpected stops it. */
export function applyStableIdentity(
  folder,
  changesByFile = { ...newsOf('stable'), ...IDENTITY }
) {
  for (const [file, changes] of Object.entries(changesByFile)) {
    const path = join(folder, file);
    let text = readFileSync(path, 'utf8');
    for (const change of changes) text = changeOnce(text, change, file);
    writeFileSync(path, text);
  }
  for (const path of PLACES.flatMap((place) => filesAt(join(folder, place)))) {
    const before = readFileSync(path, 'utf8');
    let text = before;
    for (const [from, to] of NAMES) text = text.replaceAll(from, to);
    if (text !== before) writeFileSync(path, text);
  }
  assertNames(folder);
}

/** What this release is made of. */
export const RELEASE_INPUTS = { engine, tree: APP_TREE, guard: assertReady };
/** The apps for other computers are still made of the source before it. */
const EARLIER_VERSION = '1.1.1';
const EARLIER_INPUTS = {
  engine: earlier,
  tree: EARLIER_TREE,
  guard: assertSafeguards,
};

export async function makeStable({
  folder,
  source,
  version,
  inputs = EARLIER_INPUTS,
}) {
  const { engine, tree, guard } = inputs;
  if (inputs === EARLIER_INPUTS && version !== EARLIER_VERSION)
    throw new Error(`This source is ${EARLIER_VERSION}, not ${version}`);
  const build = buildFor(version);
  if (existsSync(join(folder, '.git')))
    throw new Error('Work on a copy, not on a checkout');
  if (!/^[a-f0-9]{40}$/u.test(source ?? ''))
    throw new Error('The commit of the app is required');
  const news = newsFor(version);
  await assertPages(folder);
  assertOff(folder);
  await guard(folder);

  applyStableIdentity(folder, {
    ...startupFixtures(APP),
    ...newsOf('stable'),
    ...IDENTITY,
  });
  await writeChanges(folder, news);

  const manifest = join(folder, APP, 'package.json');
  const text = readFileSync(manifest, 'utf8');
  const old = JSON.parse(text).version;
  writeFileSync(
    manifest,
    changeOnce(
      text,
      [`  "version": "${old}",\n`, `  "version": "${version}",\n`],
      'package.json'
    )
  );
  const packaging = join(folder, APP, 'packaging');
  // The checkout packs the icon of Nightly. An older source has only that one.
  const own = join(packaging, 'icon-stable.icns');
  // It keeps its own name too, because a test of the app reads every icon.
  if (existsSync(own)) copyFileSync(own, join(packaging, 'icon.icns'));
  const builder = join(packaging, 'electron-builder.json');
  const config = JSON.parse(readFileSync(builder, 'utf8'));
  config.buildVersion = build;
  // As text, because the scripts that check the app read nothing else.
  Object.assign(config.mac.extendInfo, {
    TuturuuuBuild: build,
    TuturuuuAppTree: tree,
    TuturuuuSourceCommit: source,
    TuturuuuStoreFormats: await formatsOf(folder),
    LumenDataFormat: engine.lumenFormat,
  });
  writeFileSync(builder, `${JSON.stringify(config, null, 2)}\n`);
  // No engine can be loaded from anywhere by this version.
  writeFileSync(
    join(packaging, 'engine.json'),
    `${JSON.stringify({ version: '0.0.0', name: engine.name, commit: engine.commit, sha256: { 'lumen-darwin-arm64': engine.sha256 } }, null, 2)}\n`
  );
  writeSource(folder, {
    commit: source,
    engine: engine.name,
    format: Number(engine.lumenFormat),
  });
  return { build };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, destination, ...rest] = process.argv.slice(2);
  if (!destination || rest.length)
    throw new Error('A checkout and a new folder are required');
  const request = requestFrom(process.env);
  assertSource(source, request.source);
  const folder = copySource(source, destination);
  assertAppTree(treeOf(folder));
  const { build } = await makeStable({
    folder,
    ...request,
    inputs: RELEASE_INPUTS,
  });
  console.log(`Made the source of Tuturuuu ${request.version}, build ${build}`);
}
