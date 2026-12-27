import { registerHooks } from 'node:module';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, safeStorage, seen } from './fake-electron.ts';
import { aMac, snapshot, task, temporary } from './this-mac-help.ts';

// The start of the released app, in its real order. Only macOS and Electron
// are stand-ins, and macOS takes its time, as it does for `codesign`.
const asked: string[] = [];
/** How often macOS gives no answer to what the app asks first. */
let silent = 0;
Object.assign(globalThis, {
  // Nothing has a mark here, so nothing is taken off.
  answerAtOnce: (file: string, args: string[]) => {
    asked.push([file, ...args].join(' '));
    return { status: 1, stderr: 'No such xattr' };
  },
  answerFirst: (file: string) => {
    asked.push(file);
    if (silent-- > 0) throw new Error('no answer in time');
    return `${process.execPath}\n`;
  },
  answerForMac: (
    file: string,
    _args: string[],
    _options: object,
    done: (error: null, out: string) => void
  ) => {
    asked.push(file);
    const out = file === '/bin/ps' ? `${process.execPath}\n` : '';
    setTimeout(done, 40, null, out);
  },
});
const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier === 'electron')
      return { url: fake, format: 'module-typescript', shortCircuit: true };
    if (specifier === 'node:child_process')
      return {
        // Lumen's engine never starts here, so its call may be empty.
        url: 'data:text/javascript,export const execFile = answerForMac; export const execFileSync = answerFirst; export const spawn = null; export const spawnSync = answerAtOnce',
        format: 'module',
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});

/**
 * A planner with one task, then `main.ts`. It runs once in a process, so each
 * file with such a start holds one test.
 */
export async function startMain(
  t: TestContext,
  variables: Record<string, string> = {},
  prepare: (folder: string) => void = () => {},
  unanswered = 0
) {
  const folder = temporary(t);
  prepare(folder);
  silent = unanswered;
  const mac = await aMac(t, folder);
  const { store } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  store.db.close();
  const before = Object.keys(snapshot(mac.root));

  t.mock.method(globalThis, 'setInterval', () => ({ unref() {} }));
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  // The test runner, or a program around it, sets some of its own. A start by
  // a person has none.
  for (const name of Object.keys(process.env))
    if (/^(?:NODE|ELECTRON|DYLD)_/.test(name)) delete process.env[name];
  Object.assign(process.env, variables);
  Object.assign(app, { isPackaged: true, getPath: () => folder });
  Object.assign(safeStorage, mac.chain.keychain);
  await import('../src/main/main.ts');
  t.after(() => {
    app.emit('will-quit', { preventDefault() {} });
    for (const window of seen.windows) window.destroy();
    for (const contents of seen.contents) contents.close();
  });
  await sleep(10);
  return { mac, before, asked };
}
