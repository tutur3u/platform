import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  realpathSync,
  lstatSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const sha = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
const run = (tool, ...args) =>
  execFileSync(tool, args, { encoding: 'utf8' }).trim();

function prepare(build) {
  if (!['1', '2'].includes(build)) throw new Error('Unknown diagnostic build');
  const config = 'packaging/electron-builder.json';
  const builder = read(config);
  const pkg = read('package.json');
  pkg.version = '0.0.' + build;
  builder.buildVersion = build;
  builder.mac.extendInfo.TuturuuuBuild = build;
  writeFileSync(config, JSON.stringify(builder));
  writeFileSync('package.json', JSON.stringify(pkg));
}

export function checkPair(pair, expected) {
  if (pair.length !== 2) throw new Error('Expected two packages');
  for (const [index, item] of pair.entries()) {
    const number = String(index + 1);
    if (
      item.id !== expected.id ||
      item.version !== '0.0.' + number ||
      item.build !== number ||
      item.desktopBuild !== number
    )
      throw new Error('Unexpected package identity');
    if (
      !/^[a-f0-9]{64}$/u.test(expected.engine) ||
      item.engine !== expected.engine
    )
      throw new Error('Unexpected packaged engine');
  }
}

export function inspectNative(contents, exe, arch) {
  if (!exe || /[/\\]/u.test(exe) || exe === '.' || exe === '..')
    throw new Error('Invalid executable name');
  const electron = 'Frameworks/Electron Framework.framework/Versions/A';
  const paths = [
    'MacOS/' + exe,
    'Resources/lumen/lumen',
    'Resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/prebuilds/darwin-x64.node',
    electron + '/Electron Framework',
    electron + '/Helpers/chrome_crashpad_handler',
    electron + '/Libraries/libffmpeg.dylib',
    electron + '/Libraries/libvk_swiftshader.dylib',
    'Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt',
    ...['Mantle', 'ReactiveObjC', 'Squirrel'].map(
      (name) => 'Frameworks/' + name + '.framework/Versions/A/' + name
    ),
    ...['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map((suffix) => {
      const name = exe + ' Helper' + suffix;
      return 'Frameworks/' + name + '.app/Contents/MacOS/' + name;
    }),
  ];
  for (const path of paths) {
    if (arch(join(contents, path)) !== 'x86_64')
      throw new Error('Expected x86_64 in ' + path);
  }
}

function inspect(folder) {
  const apps = readdirSync(folder).filter((name) => name.endsWith('.app'));
  if (apps.length !== 1) throw new Error('Expected one app');
  const contents = join(folder, apps[0], 'Contents');
  const field = (name) =>
    run(
      '/usr/bin/plutil',
      '-extract',
      name,
      'raw',
      '-o',
      '-',
      join(contents, 'Info.plist')
    );
  inspectNative(contents, field('CFBundleExecutable'), (file) => {
    if (!lstatSync(file).isFile()) throw new Error('Expected regular file');
    const arch = run('/usr/bin/lipo', '-archs', file);
    console.log(arch, sha(file), file.slice(folder.length));
    return arch;
  });
  return {
    id: field('CFBundleIdentifier'),
    version: field('CFBundleShortVersionString'),
    build: field('CFBundleVersion'),
    desktopBuild: field('TuturuuuBuild'),
    engine: sha(join(contents, 'Resources/lumen/lumen')),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    process.platform !== 'darwin' ||
    process.arch !== 'x64' ||
    process.cwd() !==
      realpathSync(join(process.env.RUNNER_TEMP, 'intel/desktop'))
  )
    throw new Error('Only in a disposable hosted Intel build');
  const [action, build] = process.argv.slice(2);
  if (action === 'prepare') prepare(build);
  else if (action === 'inspect') {
    const pair = ['../package-1', '../package-2'].map(inspect);
    checkPair(pair, {
      id: read('packaging/electron-builder.json').appId,
      engine: sha('../engine/dist/preview/lumen-darwin-x64'),
    });
    console.log('Verified Intel packages', pair);
  } else throw new Error('Unknown diagnostic action');
}
