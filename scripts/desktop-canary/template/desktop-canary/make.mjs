// Usage: make.mjs APP_ID FOLDER ENGINE SHA256 CERTIFICATE LUMEN_FORMAT NAME COMMIT [SOURCE]
// Turns a copy of the source of Tuturuuu (Nightly) into Tuturuuu (Canary) or
// into the app for a trial with a copy of Lumen: private test versions with a
// name, an ID, a data folder and an icon of their own, without updates. FOLDER is a copy without Git, never a checkout. ENGINE
// is the program of Lumen to put inside, and SHA256 is its checksum.
// CERTIFICATE must be developer-id. LUMEN_FORMAT
// is the number of steps that ENGINE's source has for its database. The app says
// it in its Info.plist, beside the formats of the planner that it can open, so
// that no older app is installed over newer data.
// NAME is the engine's own version, and COMMIT is the source it was built from.
// SOURCE is the commit of this app. The page "About" shows it.
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { engine as pinnedEngine } from './ci-pin.mjs';
import { newsOf } from './news.mjs';
import { assertPages } from './pages.mjs';
import {
  APPS,
  assertMayHoldKeys,
  assertMayListen,
  CANARY,
  demand,
  engineOf,
  ruleFor,
  switchOn,
  TRIAL,
} from './rule.mjs';
import { writeSource } from './source.mjs';

const APP = 'apps/desktop/app';
/** Where the names stand: the app, its tests, and the checks of its files. */
const PLACES = [
  `${APP}/src`,
  `${APP}/test`,
  `${APP}/packaging/electron-builder.json`,
  `${APP}/package.json`,
  'scripts/desktop-nightly',
];
const namesFor = (id, { product, data, browser }) => [
  ['com.tuturuuu.desktop.nightly', id],
  // A link's scheme may be written in other letters.
  ['COM.Tuturuuu.Desktop.Nightly', id.toUpperCase()],
  ['Tuturuuu (Nightly)', product],
  ['Tuturuuu(Nightly)', product.replaceAll(' ', '')],
  ["'Tuturuuu Nightly'", `'${data}'`],
  // Where a start with a switch keeps its things: never another app's folder.
  ["'Tuturuuu Desktop Test'", `'${data} Test'`],
  ['TuturuuuDesktopNightly', browser],
  ["channel: 'nightly'", "channel: 'canary'"],
];

/** Canary alone has this. The app for a trial does not. */
const SWITCHES = ['LUMEN_WINDOW'].map(switchOn);

/** Each text on the left stands exactly once in its file. */
export const changesFor = (id, { bar } = APPS[id]) => ({
  [`${APP}/src/main/this-mac/gate.ts`]: ruleFor(id),
  ...newsOf('canary'),
  [`${APP}/src/main/config.ts`]: [
    [
      `export const UPDATE_FEED_URL: string | null =
  \`\${UPDATE_RELEASES_URL}latest/releases.json\`;`,
      'export const UPDATE_FEED_URL: string | null = null;',
    ],
    ...(id === CANARY ? SWITCHES : []),
  ],
  // The app for a trial says in the bar what it holds, and the bar has nothing
  // but Lumen. The other one is named in its title only.
  ...(id === TRIAL && {
    [`${APP}/src/main/app-bar.ts`]: [
      [
        '>${buttons}</nav>',
        `>\${buttons}<small>\${languageOf(locale) === 'vi' ? '${bar.vi}' : '${bar.en}'}</small></nav>`,
      ],
      [
        '</style>\n<nav',
        [
          'small { flex: none; padding: 6px 2px 2px; font-size: 10px; line-height: 12px; text-align: center; color: rgb(var(--ink) / .72); }',
          'button:not([data-app=lumen]), hr { display: none !important; }',
          '</style>',
          '<nav',
        ].join('\n'),
      ],
    ],
  }),
  // Each version packs only the icons with its own sign, and those without.
  [`${APP}/packaging/electron-builder.json`]: [
    ['"!dist/main/private-update/**"', '"!dist/main/no-private-update.js"'],
    ...(id === CANARY
      ? [
          ['"!dist/main/val/**"', '"!dist/main/no-val.js"'],
          ['    "!dist/preload/val-key.cjs",\n', ''],
        ]
      : []),
    [
      '"!assets/app-icons/!(nightly|plain)/**"',
      '"!assets/app-icons/!(canary|plain)/**"',
    ],
  ],
  // Lumen's engine runs behind a fence of the system.
  [`${APP}/src/main/lumen/engine.ts`]: [
    [
      "import { setTimeout as sleep } from 'node:timers/promises';\n",
      "import { setTimeout as sleep } from 'node:timers/promises';\nimport { fence } from './fence.ts';\nimport { IS_TRIAL } from './trial.ts';\n",
    ],
    [
      '  const guardian = spawn(program, how, {\n',
      `  const [first = '', ...before] = fence(
    !IS_TRIAL,
    // Samples are online, and the person's data lies beside them.
    passing ? [join(dirname(folder), 'data')] : []
  );
  const guardian = spawn(first, [...before, program, ...how], {
`,
    ],
  ],
  // The app for a trial shows Lumen and nothing else, and reaches no website.
  [`${APP}/src/main/main.ts`]: [
    ["'./no-private-update.ts'", "'./private-update/start.ts'"],
    ...(id === CANARY ? [["'./no-val.ts'", "'./val/account.ts'"]] : []),
    // The finished app has one folder, whatever it was started with.
    [
      "if (!app.commandLine.hasSwitch('user-data-dir'))\n",
      "if (app.isPackaged || !app.commandLine.hasSwitch('user-data-dir'))\n",
    ],
    [
      "import { menuTemplate } from './menu.ts';\n",
      "import { IS_TRIAL } from './lumen/trial.ts';\nimport { menuTemplate } from './menu.ts';\n",
    ],
    // This text, and those of window.ts below, are only for a trial. The
    // app has pages of its own now, and its source has changed there, so a
    // trial stops here until somebody goes through them again.
    ...(id === TRIAL
      ? [
          [
            '      const decision = decideNavigation(url);\n',
            '      if (IS_TRIAL) return;\n      const decision = decideNavigation(url);\n',
          ],
        ]
      : []),
    [
      '            if (appWindow) void run(appWindow.desk());\n',
      '            if (appWindow && !IS_TRIAL) void run(appWindow.desk());\n',
    ],
    [
      '  const target = resolveOpenLink(raw) ?? pendingLogin.resolve(raw);\n',
      '  const target = IS_TRIAL\n    ? null\n    : (resolveOpenLink(raw) ?? pendingLogin.resolve(raw));\n',
    ],
    [
      'neverListenForDevices(app.commandLine);\n',
      `neverListenForDevices(app.commandLine);
// No name leads anywhere, for any page. Lumen's engine has only a number.
if (IS_TRIAL)
  app.commandLine.appendSwitch(
    'host-resolver-rules',
    'MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'
  );
`,
    ],
  ],
  [`${APP}/src/main/lumen/service.ts`]: [
    [
      "} from './engine.ts';\n",
      "} from './engine.ts';\nimport { IS_TRIAL, mayOpen } from './trial.ts';\n",
    ],
    // Neither app opens the data that was made for the other one.
    [
      '    if (isOver() || (await reason()) !== null || isOver()) return false;\n',
      '    if (isOver() || (await reason()) !== null || isOver()) return false;\n    if (!mayOpen(host.folder)) return false;\n',
    ],
    [
      '        keychain: host.keychain,\n        offline: host.offline,\n',
      '        // The app for a trial never holds a key, and reaches nobody.\n        keychain: !IS_TRIAL && host.keychain,\n        offline: IS_TRIAL || host.offline,\n',
    ],
  ],
  // Electron brings an app of its own to try things out. A checked app holds one
  // archive, so this one goes, in the folder and in the list of Info.plist.
  [`${APP}/packaging/compiled-code.mjs`]: [
    [
      "import { readFile, writeFile } from 'node:fs/promises';\n",
      "import { execFileSync } from 'node:child_process';\nimport { readFile, unlink, writeFile } from 'node:fs/promises';\n",
    ],
    [
      '  await writeFile(path, withoutCompiledCode(program, isMac ? 1 : 0));\n',
      `  await writeFile(path, withoutCompiledCode(program, isMac ? 1 : 0));
  const contents = join(path, '../../../../..');
  const info = join(contents, 'Info.plist');
  const plutil = (...args) =>
    execFileSync('/usr/bin/plutil', args, { encoding: 'utf8' });
  const { 'Resources/default_app.asar': sample, ...rest } = JSON.parse(
    plutil('-extract', 'ElectronAsarIntegrity', 'json', '-o', '-', info)
  );
  if (!sample || Object.keys(rest).join() !== 'Resources/app.asar')
    throw new Error('Info.plist names other archives');
  await unlink(join(contents, 'Resources/default_app.asar'));
  plutil('-replace', 'ElectronAsarIntegrity', '-json', JSON.stringify(rest), info);
`,
    ],
  ],
  'scripts/desktop-nightly/electron-files.txt': [
    ['Contents/Resources/default_app.asar\n', ''],
  ],
  // The tests of what is different here.
  [`${APP}/test/main-this-mac.test.ts`]: [
    [
      "assert.deepEqual(asked, ['/bin/ps', '/bin/ps', '/usr/bin/codesign']);",
      "assert.deepEqual(asked, ['/bin/ps', '/bin/ps', '/usr/bin/codesign', '/usr/bin/codesign']);",
    ],
  ],
  [`${APP}/test/main-start-again.test.ts`]: [
    [
      "    '/usr/bin/codesign',\n  ]);\n",
      "    '/usr/bin/codesign',\n    '/usr/bin/codesign',\n  ]);\n",
    ],
  ],
  [`${APP}/test/this-mac.test.ts`]: [
    [
      '  const [ps, codesign] = asked;\n',
      '  const [ps, codesign, engine] = asked;\n',
    ],
    [
      `  assert.equal(codesign?.at(-1), '/Applications/Tuturuuu (Nightly).app');
  assert.match(codesign?.at(-2) ?? '', /^=anchor apple generic .*8H6TTBD6T8"$/);
`,
      `  const verify = ['/usr/bin/codesign', '--verify'];
  const bundle = '/Applications/Tuturuuu (Nightly).app';
  const ofApp = '=${demand(id)}';
  const ofEngine = '=${demand(engineOf(id))}';
  assert.deepEqual(codesign, [...verify, '--deep', '--strict', '-R', ofApp, bundle]);
  assert.deepEqual(engine, [
    ...[...verify, '--strict', '-R', ofEngine],
    \`\${bundle}/Contents/Resources/lumen/lumen\`,
  ]);
`,
    ],
  ],
  // The engine of the app that may hold keys is signed with a name of its own.
  ...(id !== TRIAL && {
    'scripts/desktop-nightly/app-info.mjs': [
      [
        'export const ENGINE_IDENTIFIER = `${IDENTIFIER}.lumen`;\n',
        'export const ENGINE_IDENTIFIER = `${IDENTIFIER}.engine`;\n',
      ],
    ],
  }),
  // The names change in tests too, and this line is about the other version.
  [`${APP}/test/look.test.ts`]: [
    [
      "  assert.equal(editionOf('Tuturuuu (Nightly)'), 'nightly');\n",
      "  assert.equal(editionOf(['Tuturuuu', '(Nightly)'].join(' ')), 'nightly');\n",
    ],
  ],
  [`${APP}/test/shell.test.ts`]: [
    ['  feedUrl: UPDATE_FEED_URL,\n', '  feedUrl: FEED,\n'],
    [
      'const feed = {\n',
      'const FEED = `${UPDATE_RELEASES_URL}latest/releases.json`;\nassert.equal(UPDATE_FEED_URL, null);\nconst feed = {\n',
    ],
    ['`${UPDATE_FEED_URL}?channel=other`', '`${FEED}?channel=other`'],
    ['`feed json ${UPDATE_FEED_URL}`', '`feed json ${FEED}`'],
  ],
});

function filesAt(path) {
  if (!/\.[a-z]+$/u.test(path))
    return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
      filesAt(join(path, entry.name))
    );
  return /\.(?:ts|cts|mjs|json|txt)$/u.test(path) ? [path] : [];
}

function changeOnce(text, [from, to], file) {
  if (text.split(from).length !== 2)
    throw new Error(`Not exactly once in ${file}: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
}

/** The formats of the planner that this source can open, as its app says it. */
export async function formatsOf(folder) {
  const place = join(folder, APP, 'src/main/this-mac');
  const list = join(place, 'formats.ts');
  // The number that the app writes has to come from that same list. Before there
  // was a list, there was one format.
  const hasList = existsSync(list);
  const line = hasList
    ? 'export const FORMAT = Math.max(...FORMATS);'
    : 'export const FORMAT = 1;';
  const written = readFileSync(join(place, 'database.ts'), 'utf8')
    .split('\n')
    .filter((one) => /\bFORMAT\s*=/u.test(one));
  const isAsKnown = written.length === 1 && written[0] === line;
  const formats = hasList
    ? (await import(pathToFileURL(list).href)).FORMATS
    : [1];
  if (
    !isAsKnown ||
    !Array.isArray(formats) ||
    !formats.includes(1) ||
    new Set(formats).size !== formats.length ||
    !formats.every((one) => Number.isSafeInteger(one) && one > 0)
  )
    throw new Error('The source does not say which formats it can open');
  return [...formats].sort((a, b) => a - b).join(' ');
}

/** The names that the changed source has, whatever stood there before. */
function assertNames(folder, id) {
  const read = (file) => readFileSync(join(folder, APP, file), 'utf8');
  const builder = JSON.parse(read('packaging/electron-builder.json'));
  const config = read('src/main/config.ts');
  const named = (name) =>
    config.match(new RegExp(`^export const ${name} = '([^']*)';$`, 'mu'))?.[1];
  const found = [
    builder.appId,
    builder.protocols.flatMap(({ schemes }) => schemes).join(),
    named('BUNDLE_ID'),
    named('PROTOCOL_SCHEME'),
    builder.productName,
    JSON.parse(read('package.json')).productName,
    named('PRODUCT_NAME'),
    named('DATA_NAME'),
    // The signer reads the names of the app and the engine here.
    readFileSync(join(folder, 'scripts/desktop-nightly/app-info.mjs'), 'utf8')
      .split('\n')
      .filter((line) => /^export const (?:ENGINE_)?IDENTIFIER = /u.test(line))
      .join(),
  ];
  const wanted = [
    ...Array(4).fill(id),
    ...Array(3).fill(APPS[id].product),
    APPS[id].data,
    `export const IDENTIFIER = '${id}';,export const ENGINE_IDENTIFIER = \`\${IDENTIFIER}${engineOf(id).slice(id.length)}\`;`,
  ];
  if (found.join('|') !== wanted.join('|'))
    throw new Error('The changed source has other names');
  if (id !== TRIAL) assertMayHoldKeys(engineOf(id));
  if (/^export const LUMEN_MICROPHONE: boolean = true;$/mu.test(config))
    assertMayListen(engineOf(id));
}

/** Changes the files in `folder`. Anything unexpected stops it. */
export async function makeCanary(given) {
  const { id, folder, engine, sha256, certificate, lumenFormat, name, commit } =
    given;
  if (!Object.hasOwn(APPS, id))
    throw new Error(`This step makes only ${Object.keys(APPS).join(' and ')}`);
  if (existsSync(join(folder, '.git')))
    throw new Error('Work on a copy, not on a checkout');
  if (certificate !== 'developer-id' || 'browser' in given)
    throw new Error('Only the shared Developer ID build is supported');
  if (!/^[1-9][0-9]{0,8}$/u.test(lumenFormat))
    throw new Error("The format of the engine's data is required");
  if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/u.test(name))
    throw new Error("The engine's own version is required");
  if (!/^[a-f0-9]{40}$/u.test(commit))
    throw new Error("The commit of the engine's source is required");
  // The distribution runner receives no engine bytes. Only the protected
  // signing job may attach the exact pinned executable after unpacking.
  let program;
  if (engine === null) {
    if (
      id !== CANARY ||
      !/^[a-f0-9]{40}$/u.test(given.source ?? '') ||
      Object.entries(pinnedEngine).some(
        ([key, value]) => given[key] !== value
      ) ||
      existsSync(join(folder, APP, 'engine/lumen'))
    )
      throw new Error('Expected a clean Canary and the pinned engine manifest');
  } else {
    if (!existsSync(engine)) throw new Error('There is no engine');
    program = readFileSync(engine);
    if (
      !/^[a-f0-9]{64}$/u.test(sha256) ||
      createHash('sha256').update(program).digest('hex') !== sha256
    )
      throw new Error('This is not the engine that was named');
  }
  await assertPages(folder);

  for (const [file, changes] of Object.entries(changesFor(id))) {
    const path = join(folder, file);
    let text = readFileSync(path, 'utf8');
    for (const change of changes) text = changeOnce(text, change, file);
    writeFileSync(path, text);
  }
  for (const path of PLACES.flatMap((place) => filesAt(join(folder, place)))) {
    const before = readFileSync(path, 'utf8');
    let text = before;
    for (const [from, to] of namesFor(id, APPS[id]))
      text = text.replaceAll(from, to);
    if (text !== before) writeFileSync(path, text);
  }

  assertNames(folder, id);
  const packaging = join(folder, APP, 'packaging');
  const builder = join(packaging, 'electron-builder.json');
  const config = JSON.parse(readFileSync(builder, 'utf8'));
  // As text, because the script that installs the app reads nothing else.
  Object.assign(config.mac.extendInfo, {
    TuturuuuStoreFormats: await formatsOf(folder),
    LumenDataFormat: lumenFormat,
  });
  writeFileSync(builder, `${JSON.stringify(config, null, 2)}\n`);
  // The checks of the finished app compare the engine with this file. The
  // version is none that could be loaded from anywhere.
  writeFileSync(
    join(packaging, 'engine.json'),
    `${JSON.stringify({ version: '0.0.0', name, commit, sha256: { 'lumen-darwin-arm64': sha256 } }, null, 2)}\n`
  );
  writeSource(folder, {
    commit: given.source,
    engine: name,
    format: Number(lumenFormat),
  });
  const added = join(import.meta.dirname, 'app');
  for (const file of filesAt(added))
    copyFileSync(
      file,
      join(folder, APP, relative(added, file)),
      constants.COPYFILE_EXCL
    );
  copyFileSync(
    join(import.meta.dirname, 'icon.icns'),
    join(packaging, 'icon.icns')
  );
  if (engine === null) return;
  const place = join(folder, APP, 'engine/lumen');
  mkdirSync(dirname(place), { recursive: true });
  writeFileSync(place, program, { mode: 0o755 });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [
    id,
    folder,
    engine,
    sha256,
    certificate,
    lumenFormat,
    name,
    commit,
    source,
  ] = process.argv.slice(2);
  if (!commit || process.argv.length > 11)
    throw new Error(
      'An ID, a folder, an engine, its checksum, a certificate, the format of its data, its name and its commit are required'
    );
  await makeCanary({
    id,
    folder: resolve(folder),
    engine: resolve(engine),
    sha256,
    certificate,
    lumenFormat,
    name,
    commit,
    source,
  });
  console.log(`Made the source of ${id} with the engine ${name}`);
  console.log(`Its source is ${commit}, and its checksum ${sha256}`);
}
