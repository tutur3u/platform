import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { readRelease } from '../../apps/desktop/app/src/main/update-notice.ts';
import afterPack from '../../apps/desktop/app/packaging/compiled-code.mjs';
import {
  assertInfo,
  DATA_NAME,
  ENGINE_ENTITLEMENTS,
  ENGINE_IDENTIFIER,
  ENTITLEMENTS,
  IDENTIFIER,
  PRODUCT,
  VERSION,
} from './app-info.mjs';
import {
  fixture,
  prepareFixture,
  validIdentities,
  withMacosSigning,
} from '../desktop-deployment/developer-id-fixture.mjs';
import {
  assertContents,
  assertFiles,
  DATABASE_MODULE,
  ENGINE,
} from './contents.mjs';
import { assertEngineBytes, engineAddress } from './engine.mjs';
import {
  checksums,
  FEED_URL,
  RELEASE_FILES,
  updateFeed,
} from './release-files.mjs';
import {
  assertEntitlementsFile,
  assertRequirement,
  assertSignatures,
} from './signature.mjs';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const builder = JSON.parse(
  await read('apps/desktop/app/packaging/electron-builder.json')
);
const info = {
  CFBundleIdentifier: IDENTIFIER,
  CFBundleName: PRODUCT,
  CFBundleShortVersionString: VERSION,
  CFBundleVersion: VERSION,
  CFBundleIconFile: 'icon.icns',
  CFBundleURLTypes: [{ CFBundleURLSchemes: [IDENTIFIER] }],
  ElectronSquirrelPreventDowngrades: true,
  LSFileQuarantineEnabled: true,
  NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
  NSCameraUsageDescription: builder.mac.extendInfo.NSCameraUsageDescription,
  NSMicrophoneUsageDescription:
    builder.mac.extendInfo.NSMicrophoneUsageDescription,
  ElectronAsarIntegrity: {
    'Resources/app.asar': { algorithm: 'SHA256', hash: 'a'.repeat(64) },
  },
};

test('Info.plist carries our own values, not the ones Electron ships', () => {
  assertInfo(info);
  for (const change of [
    { NSCameraUsageDescription: 'This app needs access to the camera' },
    { NSMicrophoneUsageDescription: undefined },
    { CFBundleIdentifier: 'com.tuturuuu.lumen' },
    { CFBundleIconFile: 'electron.icns' },
    { CFBundleVersion: `${VERSION}.7` },
    { CFBundleURLTypes: [{ CFBundleURLSchemes: [IDENTIFIER, 'https'] }] },
    { ElectronSquirrelPreventDowngrades: false },
    { LSFileQuarantineEnabled: undefined },
    { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } },
    { ElectronAsarIntegrity: {} },
  ])
    assert.throws(() => assertInfo({ ...info, ...change }));
});

const grants = ['cs.allow-jit', 'device.audio-input', 'device.camera'].map(
  (name) => `com.apple.security.${name}`
);
const signature = {
  details: [
    'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+1',
    'Authority=Developer ID Application: Fixture (TEAM123456)',
    'Timestamp=22 Dec 2026 at 18:00:00',
    'TeamIdentifier=TEAM123456',
  ].join('\n'),
  grants: Object.fromEntries(grants.map((key) => [key, true])),
};

const engineGrants = { 'com.apple.security.cs.allow-jit': true };

const FUSE_MARK = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
/** What `compiled-code.mjs` leaves in the program. */
const CLOSED = `\0Disabled by NODE_COMPILE_CACHE\0\0NODE_COMPILE_CACHE${'\0'.repeat(9)}`;
const fuses = (states, version = 1) =>
  `${FUSE_MARK}${String.fromCharCode(version, states.length)}${states}${CLOSED}`;
const FUSES = fuses('010011001');

async function verifyHelper(
  change = {},
  missing = '',
  part = '(Renderer).app',
  program = FUSES
) {
  const app = join(await mkdtemp(join(tmpdir(), 'nightly-')), 'App.app');
  try {
    const framework = join(
      app,
      'Contents/Frameworks/Electron Framework.framework/Versions/A'
    );
    await mkdir(framework, { recursive: true });
    await writeFile(
      join(framework, 'Electron Framework'),
      `before ${program} after`,
      'latin1'
    );
    for (const kind of ['', ' (GPU)', ' (Plugin)', ' (Renderer)'])
      if (kind !== missing || !missing)
        await mkdir(
          join(app, 'Contents/Frameworks', `${PRODUCT} Helper${kind}.app`),
          { recursive: true }
        );
    await assertSignatures(app, 'TEAM123456', {
      inspect: (_command, args) => {
        const path = args.at(-1);
        const usual = path.endsWith(ENGINE)
          ? { ...signature, grants: engineGrants }
          : signature;
        const current = path.endsWith(part) ? { ...usual, ...change } : usual;
        return args.includes('--entitlements')
          ? {
              status: 0,
              // The property list on one line, then the values the parser returns.
              stdout: `<plist><dict>${Object.keys(current.grants)
                .map((key) => `<key>${key}</key>`)
                .join('')}</dict></plist>\n${JSON.stringify(current.grants)}`,
            }
          : { status: 0, stderr: current.details };
      },
      parse: (output) => JSON.parse(output.split('\n')[1]),
    });
  } finally {
    await rm(join(app, '..'), { recursive: true });
  }
}

test('one weak helper signature stops the release', async () => {
  await verifyHelper();
  await assert.rejects(verifyHelper({}, ' (GPU)'));
  for (const [from, to] of [
    ['0x10000(runtime)', '0x2(adhoc)'],
    ['Developer ID Application', 'Apple Development'],
    ['Timestamp=', 'Signed Time='],
    ['TeamIdentifier=TEAM123456', 'TeamIdentifier=OTHER12345'],
  ])
    await assert.rejects(
      verifyHelper({ details: signature.details.replace(from, to) })
    );
  for (const extra of [
    { 'com.apple.security.cs.disable-library-validation': true },
    { 'com.apple.security.get-task-allow': true },
    { 'keychain-access-groups': true },
    { 'com.apple.security.device.camera': false },
  ])
    await assert.rejects(
      verifyHelper({ grants: { ...signature.grants, ...extra } })
    );
});

test('a weak signature of the database module stops the release', async () => {
  for (const [from, to] of [
    ['0x10000(runtime)', '0x2(adhoc)'],
    ['TeamIdentifier=TEAM123456', 'TeamIdentifier=OTHER12345'],
  ])
    await assert.rejects(
      verifyHelper(
        { details: signature.details.replace(from, to) },
        '',
        'better-sqlite3-multiple-ciphers/prebuilds/darwin-arm64.node'
      ),
      /our team/u
    );
});

test('the engine of Lumen is ours and has none of the rights of the app', async () => {
  for (const change of [
    { grants: signature.grants },
    { grants: {} },
    {
      grants: {
        ...engineGrants,
        'com.apple.security.cs.disable-library-validation': true,
      },
    },
    { details: signature.details.replace('0x10000(runtime)', '0x2(adhoc)') },
    { details: signature.details.replace('=TEAM123456', '=OTHER12345') },
  ])
    await assert.rejects(verifyHelper(change, '', ENGINE));

  const files = {
    [ENTITLEMENTS]: signature.grants,
    [ENGINE_ENTITLEMENTS]: engineGrants,
  };
  assertEntitlementsFile((path) => files[path]);
  for (const path of Object.keys(files))
    assert.throws(() =>
      assertEntitlementsFile((asked) => ({
        ...files[asked],
        ...(asked === path && { 'com.apple.security.device.usb': true }),
      }))
    );
});

test('the signer gives the engine its own rights, and checks them', async () => {
  const mach = Buffer.from([0xcf, 0xfa, 0xed, 0xfe]);
  const module = 'Contents/Resources/module.node';
  const [own, small] = await Promise.all(
    [ENTITLEMENTS, ENGINE_ENTITLEMENTS].map((path) => readFile(path, 'utf8'))
  );
  /** Signs, and says which entitlements each program was given. */
  const sign = async (
    engineAnswer,
    program = ENGINE,
    identifier = ENGINE_IDENTIFIER
  ) => {
    const given = {};
    const names = {};
    let failure;
    await fixture(async (directory) => {
      const app = join(directory, `${PRODUCT}.app`);
      await prepareFixture(app, IDENTIFIER);
      for (const path of [ENGINE, module]) {
        await mkdir(dirname(join(app, path)), { recursive: true });
        await writeFile(join(app, path), mach);
      }
      failure = await withMacosSigning(
        ({ signStandaloneApp }) =>
          signStandaloneApp(app, {
            identifier: IDENTIFIER,
            entitlements: ENTITLEMENTS,
            programs: {
              [program]: { identifier, entitlements: ENGINE_ENTITLEMENTS },
            },
          }),
        {
          execute(command, args) {
            if (args[0] === 'find-identity') return validIdentities;
            if (command === 'codesign' && args[0] === '--force') {
              const path = args.at(-1).slice(app.length + 1);
              given[path] = args[args.indexOf('--entitlements') + 1];
              if (args.includes('--identifier'))
                names[path] = args[args.indexOf('--identifier') + 1];
            }
            return '';
          },
          inspect: (_command, args) =>
            args.includes('--entitlements')
              ? {
                  status: 0,
                  stdout: args.at(-1).endsWith(ENGINE) ? engineAnswer : own,
                }
              : {
                  status: 0,
                  stderr: `Identifier=${IDENTIFIER}\nTeamIdentifier=TEAM123456\n`,
                },
        }
      ).then(
        () => null,
        (error) => error.message
      );
    });
    return { given, names, failure };
  };
  const { given, names, failure } = await sign(small);
  assert.equal(failure, null);
  assert.equal(given[ENGINE], ENGINE_ENTITLEMENTS);
  assert.equal(given[module], ENTITLEMENTS);
  assert.equal(given[''], ENTITLEMENTS);
  assert.deepEqual(names, { [ENGINE]: 'com.tuturuuu.desktop.nightly.lumen' });
  // It carries the app's rights after all, or it is not there.
  assert.match((await sign(own)).failure, /signed-entitlements/u);
  assert.match((await sign(small, 'Contents/none')).failure, /signing-input/u);
  for (const name of [IDENTIFIER, 'com.tuturuuu.lumen', 'lumen'])
    assert.match((await sign(small, ENGINE, name)).failure, /signing-input/u);
  const script = await read('scripts/desktop-nightly/sign.mjs');
  assert.match(script, /programs: \{\s+\[ENGINE\]: \{/u);
});

test('only the pinned engine of Lumen goes into the app', async () => {
  const name = 'lumen-darwin-arm64';
  assert.match(
    engineAddress(name),
    /^https:\/\/github\.com\/tutur3u\/platform\/releases\/download\/lumen-v\d+\.\d+\.\d+\/lumen-darwin-arm64$/u
  );
  for (const other of ['lumen', 'toString', '../lumen-darwin-arm64'])
    assert.throws(() => engineAddress(other), /Unknown engine/u);
  assert.throws(() => assertEngineBytes(Buffer.from('other'), name), /pinned/u);
  assert.throws(() => assertEngineBytes(Buffer.from(''), 'toString'));
  // Compared after packing and again before signing, which changes the file.
  for (const script of ['bundle', 'sign']) {
    const text = await read(`scripts/desktop-nightly/${script}.mjs`);
    assert.match(text, /^await assertEngine\(app\);$/mu, script);
  }
  const sign = await read('scripts/desktop-nightly/sign.mjs');
  assert.ok(
    sign.indexOf('await assertEngine(app)') <
      sign.indexOf('withMacosSigning(async')
  );
  const fetched = await read('scripts/desktop-nightly/fetch-engine.mjs');
  assert.ok(
    fetched.indexOf('assertEngineBytes(bytes') <
      fetched.indexOf('await writeFile(')
  );
});

test('the packager takes the engine and its helper, and nothing beside them', () => {
  assert.deepEqual(builder.mac.extraResources, [
    { from: 'engine', to: 'lumen', filter: ['lumen', 'guardian.cjs'] },
  ]);
  assert.equal(builder.extraResources, undefined);
});

test('an app that would take compiled code from others stops the release', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nightly-'));
  const framework =
    'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
  const context = {
    appOutDir: root,
    electronPlatformName: 'darwin',
    packager: { appInfo: { productFilename: PRODUCT }, executableName: 'app' },
  };
  const pack = async (program, change = {}) => {
    const { electronPlatformName: platform } = { ...context, ...change };
    const path =
      platform === 'darwin'
        ? join(root, `${PRODUCT}.app`, framework)
        : join(root, 'app');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, program, 'latin1');
    await afterPack({ ...context, ...change });
    return readFile(path, 'latin1');
  };
  const check = (program) => verifyHelper({}, '', '(Renderer).app', program);
  const name = 'NODE_DISABLE_COMPILE_CACHE';
  const alone = `\0${name}\0`;
  const message = `Disabled by ${name}\0`;
  const switches = FUSES.replace(CLOSED, '');
  const electron = `${switches}\0NODE_COMPILE_CACHE\0${alone}${message}end`;
  try {
    // The packager really calls it, and before it signs the program again.
    assert.equal(builder.afterPack, './packaging/compiled-code.mjs');
    const packed = await pack(electron);
    await check(packed);
    // Nothing else moved: the program has the same length and the same end.
    assert.equal(packed.length, electron.length);
    assert.equal(packed.split('NODE_COMPILE_CACHE\0').length, 4);
    assert.ok(packed.startsWith(switches) && packed.endsWith('\0end'));
    const changedAlone = `\0NODE_COMPILE_CACHE${'\0'.repeat(9)}`;
    for (const program of [
      electron,
      switches,
      packed + alone,
      packed.replace(changedAlone, 'x'.repeat(changedAlone.length)),
      packed.replace('Disabled by NODE', 'Disabled by CODE'),
    ])
      await assert.rejects(check(program), /compiled code/u);
    for (const program of [
      switches,
      `${switches}${message}`,
      `${switches}${alone}`,
      electron + alone,
      electron + message,
      `${electron}${name}\0`,
      packed,
    ])
      await assert.rejects(pack(program), /program has changed/u);
    const linux = { electronPlatformName: 'linux' };
    assert.ok(!(await pack(`${switches}${message}`, linux)).includes(name));
    await assert.rejects(pack(electron, linux), /program has changed/u);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('one changed switch inside Electron stops the release', async () => {
  const check = (program) => verifyHelper({}, '', '(Renderer).app', program);
  await check(FUSES);
  const states = '010011001';
  for (const [index, state] of [...states].entries())
    for (const other of [state === '1' ? '0' : '1', 'r'])
      await assert.rejects(
        check(fuses(states.slice(0, index) + other + states.slice(index + 1))),
        /switches in Electron/u
      );
  for (const program of [
    '',
    fuses(`${states}1`),
    fuses(states.slice(1)),
    fuses(states, 2),
    // A second set would leave open which one counts.
    FUSES + FUSES,
  ])
    await assert.rejects(check(program), /switches in Electron/u);
  // The same as what the packager is told, in Electron's order.
  const { resetAdHocDarwinSignature: _, ...told } = builder.electronFuses;
  assert.deepEqual(Object.values(told).map(Number).join(''), '0100110');
});

const MODULE = 'node_modules/better-sqlite3-multiple-ciphers';
const packed = [
  'package.json',
  'dist/main/main.js',
  'dist/page/start.js',
  'dist/preload/preload.cjs',
  'dist/preload/this-mac.cjs',
  'assets/this-mac/this-mac.css',
  `${MODULE}/LICENSE`,
  `${MODULE}/lib/index.js`,
];

/** An app folder whose archive names these files, with others beside it. */
async function checkContents(inside, beside) {
  const app = await mkdtemp(join(tmpdir(), 'nightly-'));
  try {
    const root = { files: {} };
    const add = (path, entry) => {
      const names = path.split('/');
      const last = names.pop();
      let at = root;
      for (const name of names) at = at.files[name] ??= { files: {} };
      at.files[last] = entry;
    };
    for (const path of inside) add(path, { size: 0, offset: '0' });
    for (const path of beside) add(path, { size: 0, unpacked: true });
    const list = Buffer.from(JSON.stringify(root));
    const sizes = Buffer.alloc(16);
    sizes.writeUInt32LE(list.length, 12);
    const resources = join(app, 'Contents/Resources');
    for (const path of ['some/file', ...beside])
      await mkdir(join(resources, 'app.asar.unpacked', path, '..'), {
        recursive: true,
      });
    await writeFile(join(resources, 'app.asar'), Buffer.concat([sizes, list]));
    for (const path of beside)
      await writeFile(join(resources, 'app.asar.unpacked', path), '');
    await assertContents(app);
  } finally {
    await rm(app, { recursive: true });
  }
}

test('the app holds our files, one database module and nothing else', async () => {
  await checkContents(packed, [DATABASE_MODULE]);
  for (const more of [
    `${MODULE}/deps/sqlite3/sqlite3.c`,
    'node_modules/node-addon-api/napi.h',
    'src/main/main.ts',
    'package.json.map',
  ])
    await assert.rejects(checkContents([...packed, more], [DATABASE_MODULE]));
  for (const path of packed)
    await assert.rejects(
      checkContents(
        packed.filter((other) => other !== path),
        [DATABASE_MODULE]
      )
    );
  for (const beside of [
    [],
    [DATABASE_MODULE, `${MODULE}/lib/index.js`],
    [`${MODULE}/prebuilds/linux-x64.node`],
  ])
    await assert.rejects(checkContents(packed, beside), /beside the archive/u);
});

test('a file that Electron and we did not bring stops the release', async () => {
  const app = await mkdtemp(join(tmpdir(), 'nightly-'));
  const add = async (path) => {
    const [name, leadsTo] = path.split(' -> ');
    await mkdir(dirname(join(app, name)), { recursive: true });
    await (leadsTo
      ? symlink(leadsTo, join(app, name))
      : writeFile(join(app, name), ''));
  };
  const frameworks = 'Contents/Frameworks';
  try {
    const list = await read('scripts/desktop-nightly/electron-files.txt');
    const expected = [
      ...list.trimEnd().split('\n'),
      'Contents/Resources/LICENSE.electron.txt',
      'Contents/Resources/LICENSES.chromium.html',
      'Contents/Resources/app.asar',
      `Contents/Resources/app.asar.unpacked/${DATABASE_MODULE}`,
      'Contents/Resources/icon.icns',
      'Contents/Resources/lumen/lumen',
      'Contents/Resources/lumen/guardian.cjs',
    ];
    for (const path of expected) await add(path);
    await assertFiles(app);
    // Signing and Apple's ticket add these.
    for (const path of [
      'Contents/CodeResources',
      'Contents/_CodeSignature/CodeResources',
      `${frameworks}/Squirrel.framework/Versions/A/_CodeSignature/CodeResources`,
      `${frameworks}/${PRODUCT} Helper.app/Contents/_CodeSignature/CodeResources`,
    ])
      await add(path);
    await assertFiles(app);
    for (const path of [
      `${frameworks}/extra.dylib`,
      'Contents/Resources/extra.js',
      'Contents/Resources/lumen/extra',
      'Contents/Resources/_CodeSignature/CodeResources',
      'Contents/MacOS/extra',
      `${frameworks}/Extra.framework/Versions/A/_CodeSignature/extra`,
      `${frameworks}/Squirrel.framework/Versions/B -> A`,
      'extra',
    ]) {
      await add(path);
      await assert.rejects(assertFiles(app), /Unexpected files in the app/u);
      await rm(join(app, path.split(' -> ')[0]));
    }
    // The same name, but it leads somewhere else.
    const current = `${frameworks}/Squirrel.framework/Versions/Current`;
    await rm(join(app, current));
    await add(`${current} -> /tmp`);
    await assert.rejects(assertFiles(app), /Unexpected files in the app/u);
    await rm(join(app, current));
    await assert.rejects(assertFiles(app), /Missing in the app/u);
  } finally {
    await rm(app, { recursive: true });
  }
});

test('the files are compared before signing and in the finished app', async () => {
  for (const name of ['bundle', 'sign', 'verify']) {
    const text = await read(`scripts/desktop-nightly/${name}.mjs`);
    assert.match(text, /^ *await assertContents\(app\);$/mu, name);
    assert.match(text, /^ *await assertFiles\(app\);$/mu, name);
  }
  const sign = await read('scripts/desktop-nightly/sign.mjs');
  assert.ok(
    sign.indexOf('assertFiles(app)') < sign.indexOf('withMacosSigning(async')
  );
  // The list belongs to one version of Electron.
  const { devDependencies } = JSON.parse(
    await read('apps/desktop/app/package.json')
  );
  assert.equal(devDependencies.electron, '45.8.2');
});

test('the feed names one version with its digest, in the pinned place', async () => {
  const file = { sha256: 'b'.repeat(64), size: 7 };
  const { currentRelease, releases } = updateFeed('0.1.0', '', file);
  assert.equal(currentRelease, '0.1.0');
  assert.equal(releases[0].version, '0.1.0');
  assert.equal(
    releases[0].updateTo.url,
    'https://github.com/tutur3u/platform/releases/download/desktop-preview-v0.1.0/Tuturuuu-Nightly-macos-arm64.zip'
  );
  assert.equal(releases[0].updateTo.sha256, file.sha256);
  assert.equal(releases[0].updateTo.size, 7);
  for (const version of ['v0.1.0', '0.1', '0.01.0', '0.1.0-nightly.1'])
    assert.throws(() => updateFeed(version, '', file));
  assert.throws(() => updateFeed('0.1.0', '', { ...file, sha256: '' }));
  const config = await read('apps/desktop/app/src/main/config.ts');
  const base = config.match(/UPDATE_RELEASES_URL =\s*'([^']+)'/u)[1];
  assert.equal(FEED_URL, `${base}latest/releases.json`);
});

test('the app can read which version the feed names', () => {
  const published = '2026-12-25T01:00:00.000Z';
  const made = updateFeed('0.1.8', published, {
    sha256: 'a'.repeat(64),
    size: 1,
  });
  assert.deepEqual(readRelease(JSON.stringify(made)), {
    version: '0.1.8',
    published: Date.parse(published),
  });
});

test('an update keeps access to the saved sign-in key', () => {
  const rule =
    'designated => identifier "com.tuturuuu.desktop.nightly" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = TEAM123456';
  assertRequirement(`${rule}\n`, 'TEAM123456');
  assertRequirement(`# ${rule}\n`, 'TEAM123456');
  for (const other of [
    '',
    '# designated => cdhash H"0123456789012345678901234567890123456789"',
    rule.replace('com.tuturuuu.desktop.nightly', 'com.tuturuuu.lumen'),
    rule.replace('TEAM123456', 'OTHER12345'),
    `cdhash H"00" or ${rule}`,
    rule.replace(' and certificate leaf', ' or certificate leaf'),
  ])
    assert.throws(() => assertRequirement(other, 'TEAM123456'));
});

test('checksums refuse any other set of files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nightly-'));
  try {
    for (const name of RELEASE_FILES)
      await writeFile(join(directory, name), name);
    assert.equal((await checksums(directory)).trim().split('\n').length, 3);
    await writeFile(join(directory, 'extra'), '');
    await assert.rejects(checksums(directory));
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('the app and its release check agree on where the data stays', async () => {
  const config = await read('apps/desktop/app/src/main/config.ts');
  assert.ok(config.includes(`PRODUCT_NAME = '${PRODUCT}'`));
  assert.ok(config.includes(`DATA_NAME = '${DATA_NAME}'`));
});

const workflow = await read('.github/workflows/desktop-nightly-release.yaml');
const [build, rest] = workflow.split('\n  build:\n')[1].split('\n  sign:\n');
const [sign, smoke] = rest.split('\n  smoke:\n');

test('only a chosen commit on main is released, by hand and read-only', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const job of [build, sign, smoke]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.sha == inputs\.expected_sha/u);
  }
  assert.match(on, /^ {8}options: \[macos-latest, macos-15\]$/mu);
  // Whatever name a run is started with, the credentials go to these two only.
  assert.ok(
    sign.includes(
      `contains(fromJSON('["macos-latest","macos-15"]'), inputs.mac)\n`
    )
  );
  assert.deepEqual(
    workflow.match(/^ {4}runs-on: .+$/gmu),
    Array(3).fill('    runs-on: ${{ inputs.mac }}')
  );
  assert.equal(workflow.match(/permissions:/gu).length, 1);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});

test('the planner is checked by hand, read-only and without credentials', async () => {
  const check = await read('.github/workflows/desktop-nightly-planner.yaml');
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.match(
    check,
    /^permissions:\n {2}actions: read\n {2}contents: read\n\n/mu
  );
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:/u);
  const machines = check.match(/^ {4}runs-on: .+$/gmu);
  assert.deepEqual(machines, Array(2).fill('    runs-on: macos-latest'));
  const conditions = [...check.matchAll(/^ {4}if: (.+)$/gmu)];
  assert.equal(conditions.length, machines.length);
  for (const [, condition] of conditions) {
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
  }
  // What a person types never becomes a part of a command.
  for (const [, command] of check.matchAll(/^ +run: (.+)$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  assert.equal(
    check.split('persist-credentials: false').length,
    check.split('actions/checkout@').length
  );
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.equal(check.match(/package-manager-cache: false$/gmu).length, 2);
  assert.doesNotMatch(check, /actions\/cache|cache: (?!false)/u);
  // Two locked files with details and the made-up planner, for one day.
  const kept = check.split('actions/upload-artifact@').slice(1);
  assert.deepEqual(
    kept.map((step) => step.match(/desktop-nightly-planner\/(\S+)/u)[1]),
    ['locked/details.tar.age', 'moved/', 'locked/details.tar.age']
  );
  for (const step of kept) assert.match(step, /^ +retention-days: 1$/mu);
  // The log is public: names of checks and whether there are details.
  const script = await read('scripts/desktop-nightly/planner-check.mjs');
  assert.deepEqual(script.match(/console\.[^;]+;/gu), [
    "console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);",
    "console.log('There is a file with details');",
    "console.log('There is no file with details');",
  ]);
  assert.doesNotMatch(script, /inherit|process\.std(?:out|err)/u);
  // Without this, Node prints what a failed command said.
  for (const [call] of script.matchAll(/execFileSync\([^;]+;/gu))
    assert.match(call, /\.\.\.LIMITS,[^;]*stdio: 'pipe'/u);
  assert.equal(script.match(/\bspawn\(/gu).length, 1);
  assert.match(script, /\bspawn\(command, args, options\)\.on\('error', /u);
});

test('credentials reach one step of a job that runs no dependency code', () => {
  for (const job of [build, smoke])
    assert.doesNotMatch(job, /secrets\.|vars\.|environment:/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const privileged = sign
    .split('\n      - ')
    .filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
    '        run: node scripts/desktop-nightly/sign.mjs',
  ]);
});
