// Stage the Nightly app without changing the source used by other editions.
import assert from 'node:assert/strict';
import {
  cpSync,
  globSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pagePattern, sharedInputs } from '../desktop-canary/prepare.mjs';

const root = realpathSync(resolve(import.meta.dirname, '../..'));
const app = 'apps/desktop/app';
const retired =
  'https://github.com/tutur3u/platform/releases/download/desktop-preview-';
const updates = 'https://tuturuuu.com/desktop/nightly/';
const id = 'com.tuturuuu.desktop.nightly';
const product = 'Tuturuuu (Nightly)';

function replaceOnce(text, expected, replacement) {
  const parts = text.split(expected);
  assert.equal(parts.length, 2, 'Expected exactly one Nightly input');
  return parts.join(replacement);
}

export function stage(destination) {
  const target = resolve(destination);
  const folder = join(realpathSync(dirname(target)), basename(target));
  assert.ok(folder !== root && !folder.startsWith(root + sep));
  mkdirSync(folder, { mode: 0o700 });
  function copy(relative) {
    cpSync(join(root, relative), join(folder, relative), {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter(file) {
        if (file === join(root, app, 'release')) return false;
        if (['node_modules', 'dist', '.git'].includes(basename(file)))
          return false;
        assert.ok(!lstatSync(file).isSymbolicLink(), 'Unexpected input link');
        return true;
      },
    });
  }
  copy(app);
  for (const file of sharedInputs) copy(file);
  for (const page of globSync(pagePattern, { cwd: root })) copy(page);

  const read = (file) => readFileSync(join(folder, app, file), 'utf8');
  const write = (file, text) => writeFileSync(join(folder, app, file), text);
  const builder = JSON.parse(read('packaging/electron-builder.json'));
  assert.equal(builder.appId, id);
  assert.equal(builder.productName, product);
  assert.deepEqual(builder.protocols, [
    { name: product, role: 'Viewer', schemes: [id] },
  ]);
  assert.equal(JSON.parse(read('package.json')).productName, product);
  assert.ok(
    read('src/shared/news/entries.ts').includes("CHANNEL: Channel = 'nightly'")
  );

  const config = 'src/main/config.ts';
  const source = read(config);
  for (const declaration of [
    `PRODUCT_NAME = '${product}'`,
    `BUNDLE_ID = '${id}'`,
    `PROTOCOL_SCHEME = '${id}'`,
    "DATA_NAME = 'Tuturuuu Nightly'",
  ])
    assert.ok(source.includes(`export const ${declaration};`));

  // Old previews may still ask for the retired feed under another bundle ID.
  const separate = (text) =>
    replaceOnce(text, "'Tuturuuu Desktop Test'", "'Tuturuuu Nightly Test'");
  const ownFeed = separate(replaceOnce(source, retired, updates));
  write(
    config,
    replaceOnce(
      ownFeed,
      'export const DOWNLOAD_URL = `${APP_ORIGIN}/download`;',
      'export const DOWNLOAD_URL = UPDATE_RELEASES_URL;'
    )
  );
  for (const file of [
    'test/main-switched.test.ts',
    'test/main-start-unanswered.test.ts',
  ])
    write(file, separate(read(file)));
  return folder;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  assert.equal(process.argv.length, 3, 'Expected a new destination folder');
  stage(process.argv[2]);
}
