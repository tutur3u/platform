import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { armed } from '../src/main/update-core/armed.ts';
import { NAME, OFF, PRODUCT } from '../src/main/private-update/policy.ts';

/** Says one thing, and ends with what it heard: 7 for the word, 8 for nothing. */
const child = (says: string) =>
  spawn(
    process.execPath,
    [
      '-e',
      `${says};let heard='';process.stdin.on('data',(d)=>heard+=d).on('end',()=>process.exit(heard==='Y'?7:8))`,
    ],
    { stdio: ['pipe', 'pipe', 'ignore'] }
  );

test('a helper goes on only after the word of an app that really quits', async () => {
  for (const [does, code] of [
    ['commit', 7],
    ['cancel', 8],
  ] as const) {
    const helper = child("console.log('ready')");
    const last = await armed(helper, 20_000);
    assert.equal(last.ready(), true);
    last[does]();
    assert.deepEqual(await once(helper, 'exit'), [code, null]);
    assert.equal(last.ready(), false);
  }
});

test('a helper that is not ready is given up, and hears that', async () => {
  for (const [says, limit] of [
    // The lock is taken, or the last app can't be verified.
    ['process.exit(1)', 20_000],
    ["console.log('no')", 20_000],
    ['', 300],
  ] as const) {
    const helper = child(says);
    const end = once(helper, 'exit');
    await assert.rejects(armed(helper, limit), /Helper unavailable/);
    const [code] = await end;
    assert.notEqual(code, 7);
  }
});

test('a helper that is missing never lets the app quit', async () => {
  const missing = spawn('/nowhere/ruby', [], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  await assert.rejects(armed(missing, 20_000), /Helper unavailable/);
});

const HASH = 'c'.repeat(40);
const HOME = '/Users/somebody';
const pin = {
  ...{ build: '48', arch: 'arm64', cdHash: HASH, sha256: 'a'.repeat(64) },
};
const nothing = () => {};
/** What the start finds. Each test gives its own answers. */
const fake = {
  log: [] as string[],
  app: {
    isPackaged: true,
    commandLine: { hasSwitch: () => false },
    getPath: () => HOME,
    once: (event: string, run: () => void) => {
      if (event === 'quit') fake.quit = run;
    },
  },
  quit: null as (() => void) | null,
  pendingSwap: (): object | null => null,
  goBack: async (): Promise<object> => assert.fail('nothing to bring back'),
  awaitConfirmed: async () => true,
  discardLeft: async () => {
    fake.log.push('discard');
  },
};
const call = (name: string) =>
  `${name}=(...given)=>startupFixture.${name}(...given)`;
const overrides: Record<string, string> = {
  electron:
    'export const {app}=startupFixture, powerMonitor={on(){}}, dialog={}, BaseWindow={}, webContents={}, net={isOnline:()=>true}',
  '../update-activity.ts': 'export const activity={quietFor:()=>false}',
  '../permissions.ts': 'export const isMeetPage=()=>false',
  '../../shared/news/entries.ts': "export const CHANNEL='canary'",
  '../config.ts': "export const BUNDLE_ID='com.tuturuuu.desktop.canary'",
  '../language.ts': "export const appLanguage=()=>'en'",
  '../lock/state.ts':
    'export const isLocked=()=>false, hasQuestion=isLocked, whileOpen=null',
  '../update-core/startup.ts': 'export const awaitStartup=(healthy)=>healthy()',
  './github.ts':
    "export const latest=()=>{startupFixture.log.push('latest');throw new Error('offline')}, stillOffered=null, ownerFeed=()=>({})",
  './receive.ts':
    'export const receive=null, source=null, received=null, cache=null',
  './recover.ts': `export const ${['pendingSwap', 'goBack', 'awaitConfirmed', 'discardLeft'].map(call).join(',')}, isPutOff=()=>false, isUnderWay=isPutOff`,
  './helper.ts':
    "export const prepare=null, receipt=()=>startupFixture.log.push('receipt'), STAYED='STAYED'",
  './stage.ts': `export const directory=()=>{}, read=()=>(${JSON.stringify(pin)}), info=async()=>({TuturuuuBuild:'48'}), verify=info, codeHash=async()=>'${HASH}', slot=(root)=>root+'/stage-${HASH}', preferences=()=>(${JSON.stringify({ ...OFF, autoDownload: true })}), stage=null`,
};

let starts = 0;
/** The start of the installed Canary, and its clock. */
async function startOf(t: TestContext, given: Partial<typeof fake>) {
  const before = { ...fake };
  Object.assign(fake, { log: [], quit: null }, given);
  Object.assign(globalThis, { startupFixture: fake });
  const own = ['arch', 'platform', 'execPath'].map(
    (key) => [key, Object.getOwnPropertyDescriptor(process, key)!] as const
  );
  const program = join('/Applications', NAME, 'Contents/MacOS', PRODUCT);
  for (const [key, value] of [
    ['arch', 'arm64'],
    ['platform', 'darwin'],
    ['execPath', program],
  ] as const)
    Object.defineProperty(process, key, { value, configurable: true });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const code = overrides[specifier];
      if (
        !code ||
        !/private-update\/(start\.ts\?|acknowledge\.ts)/.test(
          context.parentURL ?? ''
        )
      )
        return next(specifier, context);
      return {
        url: `data:text/javascript,${encodeURIComponent(code)}`,
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  t.after(() => {
    hooks.deregister();
    for (const [key, value] of own) Object.defineProperty(process, key, value);
    Object.assign(fake, before);
    Reflect.deleteProperty(globalThis, 'startupFixture');
    delete process.env.TUTURUUU_UPDATE_TRIAL;
    delete process.env.STAYED;
  });
  const said: unknown[][] = [];
  for (const name of ['info', 'warn', 'error'] as const)
    t.mock.method(console, name, (...words: unknown[]) => said.push(words));
  // A start of its own, as each start of the app is.
  const { privateUpdates, returnsToLastBuild } = (await import(
    new URL(
      `../src/main/private-update/start.ts?${(starts += 1)}`,
      import.meta.url
    ).href
  )) as typeof import('../src/main/private-update/start.ts');
  let first = nothing;
  t.mock.method(globalThis, 'setTimeout', (run: () => void) => {
    first = run;
    return { unref: nothing };
  });
  let isKept = () => true;
  const updates = () =>
    privateUpdates(true, {
      keptWhen: (is) => {
        isKept = is;
      },
      ...{ current: () => null, menu: nothing },
      ...{ blocked: () => false, refused: async () => null },
    });
  /** Whether it looks for another build now. */
  const looks = async () => {
    fake.log = fake.log.filter((one) => one !== 'latest');
    first();
    await turn();
    return fake.log.includes('latest');
  };
  return {
    ...{ looks, said, updates },
    isKept: () => isKept(),
    returns: () => returnsToLastBuild(true),
  };
}

test('an app in its place starts and looks for updates', async (t) => {
  const { isKept, looks, returns, said, updates } = await startOf(t, {});
  assert.equal(await returns(), false);
  updates();
  assert.equal(isKept(), true);
  assert.deepEqual(fake.log, []);
  assert.equal(await looks(), true);
  // The last app runs here, so a new one that was not taken can go.
  assert.deepEqual(fake.log, ['discard', 'latest']);
  assert.deepEqual(said, [['[updates] Failed: check, unknown']]);
});

test('the app quits only once the way back is ready, and says so at the end', async (t) => {
  const log: string[] = [];
  let isReady = true;
  const goBack = async () => ({
    ready: () => isReady,
    commit: () => log.push('commit'),
  });
  const { returns, said } = await startOf(t, {
    pendingSwap: () => ({}),
    goBack,
  });
  assert.equal(await returns(), true);
  assert.deepEqual(log, []);
  fake.quit?.();
  assert.deepEqual(log, ['commit']);
  assert.deepEqual(said, [['[updates] Not confirmed: goes back']]);
  // It was ready, and is gone since.
  isReady = false;
  fake.quit = null;
  assert.equal(await returns(), false);
  assert.equal(fake.quit, null);
});

const path = `${HOME}/Library/Application Support/Tuturuuu`;
for (const [what, given] of Object.entries({
  'the folder can’t be listed': {
    pendingSwap: () => {
      throw new Error(`EACCES: permission denied, scandir '${path}'`);
    },
  },
  'the lock is taken': {
    pendingSwap: () => ({}),
    goBack: async () => {
      throw new Error(`Helper unavailable ${path}`);
    },
  },
}))
  test(`the app opens and updates nothing if ${what}`, async (t) => {
    const { looks, returns, said, updates } = await startOf(t, given);
    assert.equal(await returns(), false);
    assert.equal(fake.quit, null);
    updates();
    assert.equal(await looks(), false);
    // One fixed line, without the name of the person or a path.
    assert.deepEqual(said, [['[updates] The last build can’t come back now']]);
  });

test('an app that is told to stay does not quit again, and updates nothing', async (t) => {
  const { isKept, looks, returns, updates } = await startOf(t, {
    pendingSwap: () => ({}),
  });
  process.env.STAYED = '1';
  assert.equal(await returns(), false);
  assert.equal(process.env.STAYED, undefined);
  updates();
  assert.equal(isKept(), false);
  assert.equal(await looks(), false);
  assert.deepEqual(fake.log, []);
});

test('a new build takes another one only after its own record is there', async (t) => {
  const record = Promise.withResolvers<boolean>();
  const { isKept, looks, returns, updates } = await startOf(t, {
    pendingSwap: () => assert.fail('the helper still watches this start'),
    awaitConfirmed: () => record.promise,
  });
  process.env.TUTURUUU_UPDATE_TRIAL = `stage-${HASH}:${'d'.repeat(48)}:48`;
  assert.equal(await returns(), false);
  updates();
  for (let count = 0; count < 5; count += 1) await turn();
  // It has said that it works. The helper may be gone, or the disk is full.
  assert.deepEqual(fake.log, ['receipt']);
  assert.equal(isKept(), false);
  assert.equal(await looks(), false);
  record.resolve(true);
  await turn();
  assert.equal(isKept(), true);
  assert.equal(await looks(), true);
});
