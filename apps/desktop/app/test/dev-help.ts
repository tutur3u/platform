import { mkdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import { app, safeStorage } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';

export const DEV = {
  channel: 'dev',
  product: 'Tuturuuu (Dev)',
  id: 'com.tuturuuu.desktop.dev',
  data: 'Tuturuuu Dev',
};

/** What macOS was asked, and what it finds: whole, but not signed by us. */
export const mac = {
  programs: [] as string[][],
  isWhole: true,
  sealId: DEV.id,
  /** The kind of certificate of our team, once the app has one. */
  signedAs: null as 'Apple Development' | 'Developer ID' | null,
  /** Other names that this signature holds for. */
  alsoSealed: [] as string[],
};
/** Only this kind has the mark in its certificate that the usual rule wants. */
const DEVELOPER_ID = 'field.1.2.840.113635.100.6.1.13';
/** Any use of the macOS Keychain. */
export const keychainUses: string[] = [];

const answer = (file: string, args: string[]) => {
  mac.programs.push([file, ...args]);
  if (file === '/bin/ps') return `${process.execPath}\n`;
  const rule = args[args.indexOf('-R') + 1];
  if (mac.isWhole && rule === `=identifier "${mac.sealId}"`) return '';
  if (
    mac.isWhole &&
    mac.signedAs &&
    [mac.sealId, ...mac.alsoSealed].some((id) =>
      rule?.includes(`identifier "${id}"`)
    ) &&
    rule?.includes('certificate leaf[subject.OU] = "8H6TTBD6T8"') &&
    (mac.signedAs === 'Developer ID' || !rule.includes(DEVELOPER_ID))
  )
    return '';
  throw new Error('code 3');
};
Object.assign(globalThis, {
  devAnswers: answer,
  devAnswersLater(
    file: string,
    args: string[],
    _options: object,
    done: (error: Error | null, out: string) => void
  ) {
    let out = '';
    try {
      out = answer(file, args);
    } catch (error) {
      return done(error as Error, '');
    }
    return done(null, out);
  },
});

// The same replacements as in the staging script of Dev.
const constant = (text: string, name: string, value: string) =>
  text.replace(
    new RegExp(`(export const ${name}(?:: \\w+)? = )'[^']*'`),
    (_all, start: string) => `${start}'${value}'`
  );
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron')
      return {
        url: new URL('./fake-electron.ts', import.meta.url).href,
        format: 'module-typescript',
        shortCircuit: true,
      };
    if (specifier === 'node:child_process')
      return {
        url: 'data:text/javascript,export const execFile = devAnswersLater; export const execFileSync = devAnswers; export const spawn = null; export const spawnSync = () => ({ status: 1, stderr: "No such xattr" })',
        format: 'module',
        shortCircuit: true,
      };
    if (
      specifier === './no-dev.ts' &&
      context.parentURL?.endsWith('/src/main/main.ts')
    )
      return next('./dev/planner.ts', context);
    return next(specifier, context);
  },
  load(url, context, next) {
    const loaded = next(url, context);
    const isConfig = url.endsWith('/src/main/config.ts');
    if (!isConfig && !url.endsWith('/src/shared/news/entries.ts'))
      return loaded;
    let source = String(loaded.source);
    source = isConfig
      ? [
          ['PRODUCT_NAME', DEV.product],
          ['BUNDLE_ID', DEV.id],
          ['DATA_NAME', DEV.data],
        ].reduce(
          (text, [name = '', to = '']) => constant(text, name, to),
          source
        )
      : constant(source, 'CHANNEL', DEV.channel);
    return { ...loaded, source };
  },
});

/** The folder of all apps and the one of Dev, as in the packaged app. */
export function aDev(t: TestContext) {
  // The database's own program has to fit the system the tests really run on.
  new Database(':memory:').close();
  const appData = temporary(t);
  const folder = join(appData, DEV.data);
  mkdirSync(folder);
  const paths: Record<string, string> = { userData: folder, appData };
  Object.assign(app, {
    isPackaged: true,
    getPath: (name: string) => paths[name] ?? folder,
  });
  const touch = (name: string) => () => {
    keychainUses.push(name);
    throw new Error('the Keychain');
  };
  Object.assign(safeStorage, {
    isEncryptionAvailable: touch('available'),
    encryptStringAsync: touch('encrypt'),
    decryptStringAsync: touch('decrypt'),
  });
  const { platform } = process;
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  t.after(() =>
    Object.defineProperty(process, 'platform', { value: platform })
  );
  Object.assign(mac, {
    isWhole: true,
    sealId: DEV.id,
    signedAs: null,
    alsoSealed: [],
  });
  mac.programs.length = 0;
  keychainUses.length = 0;
  return { appData, folder, paths };
}
