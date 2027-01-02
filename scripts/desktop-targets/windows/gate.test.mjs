// Which places the start gate accepts on Windows: the template as stage.mjs
// fills it, with the app, its folders and the process made up.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { pathToFileURL } from 'node:url';

const OURS = 'Tuturuuu.Tuturuuu_3fbz370g3eega';
const work = mkdtempSync(join(realpathSync.native(tmpdir()), 'gate-'));
after(() => rmSync(work, { recursive: true, force: true }));

function place(...parts) {
  const root = join(work, ...parts);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'Tuturuuu.exe'), '');
  return root;
}
const local = join(work, 'Local');
const installed = place('Local', 'Programs', 'Tuturuuu Desktop');
const packaged = place('WindowsApps', 'ours');
const elsewhere = place('Downloads');

const gate = join(work, 'beta-start.ts');
writeFileSync(
  gate,
  readFileSync(new URL('../beta/beta-start.ts.txt', import.meta.url), 'utf8')
    .replace('__TARGET__', 'win32')
    .replace('__ENGINE__', 'unused')
    .replace('__GUARDIAN__', 'unused')
);
const stubs = {
  electron: 'export const app = globalThis.madeUp.app; export const dialog = {};',
  './runtime-env.ts': 'export const refusedVariable = () => undefined;',
  './config.ts': "export const PROTOCOL_SCHEME = 'com.tuturuuu.desktop';",
  './system-folders.ts':
    'export const windowsFolders = () => globalThis.madeUp.folders;',
};
registerHooks({
  resolve(specifier, context, next) {
    return specifier in stubs
      ? { url: 'stub:' + specifier, shortCircuit: true }
      : next(specifier, context);
  },
  load(url, context, next) {
    return url.startsWith('stub:')
      ? { format: 'module', shortCircuit: true, source: stubs[url.slice(5)] }
      : next(url, context);
  },
});

let root = installed;
globalThis.madeUp = {
  app: { isPackaged: true, getAppPath: () => join(root, 'resources', 'app.asar') },
  folders: {},
};
const set = (name, value) =>
  Object.defineProperty(process, name, { value, configurable: true });
set('platform', 'win32');
set('arch', 'x64');
const { betaRefusal } = await import(pathToFileURL(gate).href);

async function from(folder, family, packagePath) {
  root = folder;
  set('execPath', join(folder, 'Tuturuuu.exe'));
  set('argv', [process.execPath]);
  globalThis.madeUp.folders = { local, family, packagePath };
  return betaRefusal();
}

test('outside a package only the per-user folder passes', async () => {
  assert.equal(await from(installed), null);
  assert.equal(await from(elsewhere), 'signature');
});
test('our package passes at its own path', async () => {
  assert.equal(await from(packaged, OURS, packaged), null);
});
test('another family is refused, even in the per-user folder', async () => {
  assert.equal(await from(packaged, 'Other.App_x', packaged), 'signature');
  assert.equal(await from(installed, 'Other.App_x', installed), 'signature');
});
test('a family without a path does not open another folder', async () => {
  assert.equal(await from(packaged, OURS), 'signature');
});
test('our family at a different path is refused', async () => {
  assert.equal(await from(elsewhere, OURS, packaged), 'signature');
});
