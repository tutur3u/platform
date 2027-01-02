import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PACKAGING = new URL('../packaging/', import.meta.url);
const { LEFT_OUT, programsIn } = (await import(
  new URL('programs.mjs', PACKAGING).href
)) as typeof import('../packaging/programs.mjs');
const hook = (await import(new URL('pages-there.mjs', PACKAGING).href)) as {
  default(context: {
    packager: { projectDir: string; config: { appId: string } };
  }): Promise<void>;
  onlyDevThere(app: string, id: string): Promise<void>;
  pagesThere(folder: string): void;
  licencesThere(app: string): void;
};

test('an app without its own pages is never packed', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'pages-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const put = (name: string, text: string) =>
    writeFileSync(join(folder, name), text);
  const refuses = (why: RegExp) =>
    assert.throws(() => hook.pagesThere(folder), why);
  const list = {
    '/': { file: 'index.html', type: 'text/html' },
    '/main.js': { file: 'main.js', type: 'text/javascript' },
  };
  refuses(/apps\.json/);
  put('apps.json', '{}');
  refuses(/apps\.json/);
  put('apps.json', '[]');
  refuses(/sign-in\.json/);
  put('sign-in.json', '{"en":"<p>"}');
  refuses(/sign-in form/);
  put('sign-in.json', '{"en":"<p>","vi":"<p>"}');
  refuses(/list\.json/);
  put('list.json', '{}');
  refuses(/first page/);
  put('list.json', JSON.stringify(list));
  put('index.html', '<p>');
  refuses(/main\.js/);
  put('main.js', '');
  hook.pagesThere(folder);
  // The packager asks, and looks where the build writes.
  const builder = readFileSync(
    new URL('electron-builder.json', PACKAGING),
    'utf8'
  );
  assert.equal(JSON.parse(builder).beforePack, './packaging/pages-there.mjs');
  const config = { appId: 'com.tuturuuu.desktop.nightly' };
  await assert.rejects(
    hook.default({ packager: { projectDir: folder, config } }),
    /apps\.json/
  );
});

test('a page for Dev alone is packed in no other version', async (t) => {
  const build = (channel: string, pages: string[]) => {
    const app = mkdtempSync(join(tmpdir(), 'only-dev-'));
    t.after(() => rmSync(app, { recursive: true }));
    for (const folder of ['pages', 'shared/apps', 'shared/news'])
      mkdirSync(join(app, 'dist', folder), { recursive: true });
    const put = (path: string, text: string) =>
      writeFileSync(join(app, path), text);
    put('package.json', '{"type":"module"}');
    put('dist/pages/apps.json', JSON.stringify(pages));
    put('dist/shared/news/entries.js', `export const CHANNEL = '${channel}';`);
    put(
      'dist/shared/apps/only-in-dev.js',
      "export const ONLY_IN_DEV = ['finance'];"
    );
    return app;
  };
  const id = (channel: string) => `com.tuturuuu.desktop.${channel}`;
  const others = ['nightly', 'canary', 'stable', 'canary.trial', 'sandbox'];
  for (const name of others) {
    const made = name.split('.')[0]!;
    await hook.onlyDevThere(build(made, ['notes']), id(name));
    // The page is in it all the same.
    await assert.rejects(
      hook.onlyDevThere(build(made, ['notes', 'finance']), id(name)),
      /Only Tuturuuu \(Dev\) may have these: finance/
    );
    // Built as Dev, whatever pages it says it has.
    for (const pages of [['notes'], ['notes', 'finance']])
      await assert.rejects(
        hook.onlyDevThere(build('dev', pages), id(name)),
        /may not be built as Dev/
      );
  }
  await hook.onlyDevThere(build('dev', ['notes', 'finance']), id('dev'));
});

test('an app is packed only with a list of licences that names its programs', (t) => {
  const app = mkdtempSync(join(tmpdir(), 'licences-'));
  t.after(() => rmSync(app, { recursive: true }));
  for (const folder of [
    'dist/pages/assets',
    'engine/heard',
    'node_modules/base',
  ])
    mkdirSync(join(app, folder), { recursive: true });
  const put = (name: string, text: string) =>
    writeFileSync(join(app, name), text);
  const list = (...lines: string[]) =>
    put(
      'dist/pages/assets/licences.js',
      `export default ${JSON.stringify(['A "list"\u2028', ...lines, ''].join('\n'))};\n`
    );
  const refuses = (why: RegExp) =>
    assert.throws(() => hook.licencesThere(app), why);
  put('package.json', '{"dependencies":{"base":"2.0.0"}}');
  put('node_modules/base/package.json', '{"name":"base","version":"2.0.0"}');
  put('engine/guardian.cjs', '');
  put('engine/lumen', 'one');
  const sum = createHash('sha256').update('one').digest('hex');
  const all = [
    'base 2.0.0',
    'heard, beside the engine',
    `Lumen’s engine, SHA-256 before signing ${sum}`,
  ];
  refuses(/lacks this: base 2\.0\.0/);
  for (const [at, line] of all.entries()) {
    list(...all.filter((one) => one !== line));
    refuses(new RegExp(`lacks this: ${all[at]!.slice(0, 5)}`));
  }
  list(...all);
  hook.licencesThere(app);
  // Nothing is skipped because its name begins with a dot, except Finder's notes.
  put('engine/.DS_Store', '');
  hook.licencesThere(app);
  put('engine/.hidden', '');
  refuses(/\.hidden needs a folder/);
  rmSync(join(app, 'engine/.hidden'));
  mkdirSync(join(app, 'helpers'));
  put('helpers/.hidden', '');
  refuses(/not \.hidden/);
  rmSync(join(app, 'helpers/.hidden'));
  // A package that brings another one along, and one that isn't there.
  const base = (more: object) =>
    put(
      'node_modules/base/package.json',
      JSON.stringify({ name: 'base', version: '2.0.0', ...more })
    );
  for (const kind of ['dependencies', 'optionalDependencies']) {
    base({ [kind]: { [LEFT_OUT[0]!]: '1', more: '1' } });
    refuses(/base brings more along/);
  }
  base({ dependencies: { [LEFT_OUT[0]!]: '1' } });
  hook.licencesThere(app);
  put('package.json', '{"dependencies":{"base":"2.0.0","absent":"1"}}');
  refuses(/absent is not installed/);
  put('package.json', '{"dependencies":{"base":"2.0.0"}}');
  // Another engine than the one that the list was read from.
  put('engine/lumen', 'two');
  refuses(/lacks this: Lumen/);
});

test("every package that this app packs stands in the app's own list", () => {
  const app = fileURLToPath(new URL('../', import.meta.url));
  const read = (path: string) =>
    JSON.parse(readFileSync(join(app, path), 'utf8'));
  // Stops at a package that brings another one along.
  const packages = programsIn(app).filter(({ kind }) => kind === 'package');
  assert.equal(
    packages.length,
    Object.keys(read('package.json').dependencies).length
  );
  const { files } = read('packaging/electron-builder.json');
  for (const name of LEFT_OUT)
    assert.ok(files.includes(`!**/node_modules/${name}/**`), name);
});
