import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  setImmediate as turn,
  setTimeout as delay,
} from 'node:timers/promises';
import {
  approved,
  CheckFault,
  OfferExpired,
} from '../src/main/private-update/approval.ts';
import { ACCESS } from '../src/main/private-update/github.ts';
import { NAME, OFF, PRODUCT } from '../src/main/private-update/policy.ts';
import { checkStatus, save } from '../src/main/private-update/settings.ts';
import { preferences } from '../src/main/private-update/stage.ts';
import { noticeOf } from '../src/main/updates/notice-state.ts';
import { stays } from '../src/main/updates/stays.ts';
import type { UpdateDriver } from '../src/shared/updates.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const DAY = 86400000;
const HOUR = 3600000;
const now = Date.now();
const tip = 'a'.repeat(40);
const record = {
  schema: 1,
  audience: 'owner',
  channel: 'desktop-canary',
  target: 'darwin-arm64',
  source: 'b'.repeat(40),
  minimumBuild: '47',
  expires: now + HOUR,
  size: 9,
  archive: 'd'.repeat(64),
  pin: {
    build: '48',
    arch: 'arm64',
    cdHash: 'c'.repeat(40),
    sha256: 'e'.repeat(64),
  },
  cipher: { size: 15, sha256: 'f'.repeat(64), chunks: ['f'.repeat(64)] },
};
const bytesOf = (change: object) =>
  Buffer.from(JSON.stringify({ ...record, ...change }));

function rootFor(t: test.TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'owner-offer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Loads a file of the updater with some of its imports replaced. */
async function load(
  t: test.TestContext,
  file: string,
  overrides: Record<string, string>
) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const code = overrides[specifier];
      if (!code || !context.parentURL?.endsWith(file))
        return next(specifier, context);
      return {
        url: 'data:text/javascript,' + encodeURIComponent(code),
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  t.after(() => hooks.deregister());
  return import(
    new URL('../src/main/private-update/' + file, import.meta.url).href
  );
}

function pretend(t: test.TestContext, values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    const before = Object.getOwnPropertyDescriptor(process, key)!;
    t.after(() => Object.defineProperty(process, key, before));
    Object.defineProperty(process, key, { value });
  }
}

test('only an offer that is right in all else is called expired', () => {
  const check = (change: object, key = privateKey) => {
    const bytes = bytesOf(change);
    return approved(bytes, sign(null, bytes, key), pem, 'arm64', now);
  };
  assert.equal(check({}).expires, now + HOUR);
  for (const expires of [now, now - 1, now - 30 * DAY])
    assert.throws(
      () => check({ expires }),
      (error) => error instanceof OfferExpired && error.endedAt === expires
    );
  const isOther = (error: unknown) => !(error instanceof OfferExpired);
  const expires = now - 1;
  assert.throws(
    () => check({ expires }, generateKeyPairSync('ed25519').privateKey),
    isOther
  );
  for (const change of [
    { target: 'linux-arm64' },
    { channel: 'stable' },
    { audience: 'team' },
    { source: 'HEAD' },
    { minimumBuild: '48' },
    { pin: { ...record.pin, arch: 'x64' } },
    { cipher: { ...record.cipher, chunks: ['../x'] } },
    { unchecked: true },
  ])
    assert.throws(() => check({ expires, ...change }), isOther);
  // A clock that is wrong, or an offer that lasts too long, stays a fault.
  for (const wrong of [now + DAY + 1, 0, -1, 1.5])
    assert.throws(() => check({ expires: wrong }), isOther);
});

test('a check tells why it failed and leaves nothing behind', async (t) => {
  const root = rootFor(t);
  let change: object = {};
  let key = privateKey;
  let code: number | null = null;
  let output = tip + '\n';
  let hasKey = true;
  const fixture = {
    deviceRead() {
      if (!hasKey) throw new Error('/a/path and a key');
      return Buffer.from('synthetic');
    },
    execFile(
      _program: string,
      args: string[],
      _options: unknown,
      finish: (error: object | null, output: string) => void
    ) {
      const at = args.indexOf('example/owner');
      if (args[at + 2] === 'offer') {
        const bytes = bytesOf(change);
        writeFileSync(join(args[at + 3]!, 'offer.json'), bytes);
        writeFileSync(join(args[at + 3]!, 'offer.sig'), sign(null, bytes, key));
      }
      return {
        stdin: {
          on() {},
          write: (_value: unknown, done?: () => void) => done?.(),
          end: () => finish(code === null ? null : { code }, output),
        },
      };
    },
  };
  Object.assign(globalThis, { offerFeed: fixture });
  t.after(() => Reflect.deleteProperty(globalThis, 'offerFeed'));
  pretend(t, { arch: 'arm64' });
  const { latest } = await load(t, 'github.ts?why', {
    './device.ts':
      'export const {deviceRead}=globalThis.offerFeed, decryptDevice=null',
    'node:child_process': 'export const {execFile}=globalThis.offerFeed',
  });
  const run = () =>
    latest(root, {
      repository: 'example/owner',
      hostKey: 'fixture',
      approvalPem: pem,
    });
  const fails = (why: string) =>
    assert.rejects(
      run(),
      (error) =>
        error instanceof CheckFault &&
        error.why === why &&
        error.message === 'Private update unavailable'
    );
  assert.equal((await run()).authority.tip, tip);
  code = 77;
  await fails('blocked');
  code = 1;
  await fails('server');
  code = null;
  output = 'something else';
  await fails('server');
  output = tip + '\n';
  hasKey = false;
  await fails('blocked');
  hasKey = true;
  change = { channel: 'stable' };
  await fails('refused');
  change = { expires: now - 1 };
  await assert.rejects(run(), OfferExpired);
  key = generateKeyPairSync('ed25519').privateKey;
  await fails('refused');
  assert.deepEqual(readdirSync(root), []);
});

test(
  'the reader tells a closed door from a server that is not there',
  { skip: process.platform !== 'darwin' },
  () => {
    const run = (problem: string) =>
      spawnSync(
        '/usr/bin/ruby',
        [
          '--disable-gems',
          '-e',
          `require 'open3'
def Open3.capture3(*args)
  status = Object.new
  def status.success?; false; end
  ['', ${JSON.stringify(problem)}, status]
end
${ACCESS}`,
          '--',
          'example/owner',
          'ssh-ed25519 ' + 'b'.repeat(68),
          'tip',
          '',
        ],
        { encoding: 'utf8', env: { LC_ALL: 'C' }, timeout: 10000 }
      );
    for (const problem of [
      'git@github.com: Permission denied (publickey).',
      'ERROR: Repository not found.',
    ]) {
      const { status, stdout, stderr } = run(problem);
      assert.deepEqual([status, stdout, stderr], [77, '', '']);
    }
    assert.equal(run('Could not resolve hostname github.com').status, 1);
  }
);

test('an expired offer is no failure, and is never installed', async (t) => {
  const home = rootFor(t);
  const root = join(home, 'Updates');
  const folder = join(root, 'stage-' + record.pin.cdHash);
  const lastGood = now - 5 * HOUR;
  save(root, 'switches', {
    ...OFF,
    autoDownload: true,
    autoStage: true,
    autoInstall: true,
  });
  save(root, 'checked', lastGood);
  let answer: () => object = () => ({});
  let during: (() => void) | undefined;
  let isOnline = true;
  let isRefused = false;
  let isSounding = false;
  let idle = 0;
  let first: (() => void) | undefined;
  let resume: (() => void) | undefined;
  let driver: UpdateDriver | undefined;
  let quits = (_event: { preventDefault(): void }): void => {};
  const log: string[] = [];
  const said: string[] = [];
  const window = {
    window: {
      isDestroyed: () => false,
      hide: () => log.push('hidden'),
      show: () => log.push('shown'),
    },
    // It would bring the screens of this Mac forward, right before the end.
    desk: () => assert.fail('nothing comes to the front'),
    planner: { ready: () => true, healthy: async () => true },
    canQuitForUpdate: () => true,
    quitForUpdate: () => log.push('quit'),
  };
  const info = (build: string) => ({
    CFBundleIdentifier: 'com.tuturuuu.desktop.canary',
    CFBundleExecutable: PRODUCT,
    TuturuuuBuild: build,
    TuturuuuStoreFormats: '1 2',
    LumenDataFormat: '23',
  });
  const fake = {
    isPutOff: false,
    quietFor: (seconds: number) => idle >= seconds,
    app: {
      isPackaged: true,
      commandLine: { hasSwitch: () => false },
      getPath: () => home,
      once() {},
      prependListener(_event: string, run: typeof quits) {
        quits = run;
      },
      quit: () => log.push('plain quit'),
    },
    net: { isOnline: () => isOnline },
    BaseWindow: { getAllWindows: () => [window.window] },
    powerMonitor: {
      on(_event: string, fn: () => void) {
        resume = fn;
      },
    },
    webContents: {
      getAllWebContents: () =>
        isSounding
          ? [
              {
                isDestroyed: () => false,
                getURL: () => 'home',
                isCurrentlyAudible: () => true,
              },
            ]
          : [],
    },
    latest: async () => answer(),
    async stillOffered() {},
    verify: async (_path: string, pin?: object) => info(pin ? '48' : '47'),
    preferences,
    read: () => record.pin,
    slot: () => folder,
    async stage() {
      log.push('stage');
      mkdirSync(folder, { mode: 0o700 });
    },
    async receive() {
      log.push('download');
      during?.();
    },
    async prepare() {
      log.push('prepare');
      return { ready: () => true, commit() {}, cancel() {} };
    },
  };
  Object.assign(globalThis, { offerApp: fake });
  t.after(() => Reflect.deleteProperty(globalThis, 'offerApp'));
  pretend(t, {
    arch: 'arm64',
    platform: 'darwin',
    execPath: join(home, 'Applications', NAME, 'Contents/MacOS', PRODUCT),
  });
  const { privateUpdates } = await load(t, 'start.ts?offers', {
    '../update-activity.ts': 'export const activity=offerApp',
    electron:
      'export const {app,BaseWindow,powerMonitor,webContents,net}=offerApp, dialog=null',
    '../../shared/news/entries.ts': "export const CHANNEL='canary'",
    '../config.ts': "export const BUNDLE_ID='com.tuturuuu.desktop.canary'",
    '../language.ts': "export const appLanguage=()=>'en'",
    '../lock/state.ts':
      'export const isLocked=()=>false, hasQuestion=isLocked, whileOpen=null',
    '../permissions.ts': 'export const isMeetPage=()=>false',
    './github.ts':
      'export const {latest,stillOffered}=offerApp, ownerFeed=()=>({})',
    './receive.ts':
      'export const {receive}=offerApp, source=()=>({}), received=()=>true, cache=()=>null',
    './stage.ts':
      "export const {slot,stage,verify,preferences,read}=offerApp, info=verify, directory=()=>{}, codeHash=()=>'old'",
    './helper.ts':
      'export const {prepare}=offerApp, receipt=null, STAYED="STAYED"',
    './recover.ts':
      'export const awaitConfirmed=null, discardLeft=()=>{}, goBack=null, pendingSwap=()=>null, isPutOff=()=>offerApp.isPutOff, isUnderWay=()=>false',
  });
  t.mock.timers.enable({ apis: ['Date'], now });
  t.mock.method(globalThis, 'setTimeout', (fn: () => void) => {
    first = fn;
    return { unref() {} };
  });
  t.mock.method(globalThis, 'setInterval', () => ({ unref() {} }));
  for (const level of ['info', 'warn'] as const)
    t.mock.method(console, level, (line: string) => said.push(line));
  privateUpdates(true, {
    attach(given: UpdateDriver) {
      driver = given;
      return () => {};
    },
    current: () => window,
    menu() {},
    blocked: () => false,
    refused: async () => (isRefused ? 'why' : null),
  });
  const settled = async () => {
    for (let i = 0; i < 5; i++) await turn();
  };
  const look = async () => {
    driver!.check();
    await settled();
    return driver!.read();
  };
  const offer = (expires: number) => ({
    authority: { tip, expires, repository: 'example/owner', hostKey: 'x' },
    record: { ...record, expires },
  });
  const isCalm = (endedAt: number) => {
    const news = driver!.read();
    const { is, offerEndedAt, failed, why, available, progress } = news;
    assert.deepEqual(
      { is, offerEndedAt, failed, why, available, progress },
      {
        is: 'unoffered',
        offerEndedAt: endedAt,
        failed: null,
        why: null,
        available: null,
        progress: null,
      }
    );
    assert.equal(news.canRetry, false);
    const extra = { canAccept: true, stayed: null };
    assert.equal(noticeOf(news, false, extra), null);
  };

  // The store answers with an offer whose time is over.
  const ended = now - HOUR;
  answer = () => {
    throw new OfferExpired(ended);
  };
  first!();
  await settled();
  isCalm(ended);
  assert.equal(driver!.read().current, '47');
  assert.equal(checkStatus(root, Date.now()).last, lastGood);
  assert.equal(await driver!.install(), false);
  assert.deepEqual(log, []);

  // Every other fault stays one, with its own word and nothing else.
  for (const [error, online, why] of [
    [new CheckFault('refused'), true, 'refused'],
    [new CheckFault('blocked'), false, 'blocked'],
    [new CheckFault('server'), true, 'server'],
    [new CheckFault('server'), false, 'offline'],
    [new Error('/a/path and a key'), true, 'unknown'],
  ] as const) {
    isOnline = online;
    answer = () => {
      throw error;
    };
    const news = await look();
    assert.deepEqual(
      [news.is, news.failed, news.why],
      ['failed', 'check', why]
    );
    assert.equal(news.offerEndedAt, undefined);
    assert.equal(news.canRetry, true);
    assert.equal(said.at(-1), `[updates] Failed: check, ${why}`);
  }
  isOnline = true;
  isRefused = true;
  assert.equal((await look()).why, 'blocked');
  isRefused = false;
  assert.equal(checkStatus(root, Date.now()).last, lastGood);

  // It ends while it is being downloaded, with and without an error.
  for (const isLoud of [false, true]) {
    const end = Date.now() + 60_000;
    answer = () => offer(end);
    during = () => {
      t.mock.timers.setTime(end);
      isCalm(end);
      if (isLoud) throw new Error('Private update unavailable');
    };
    await look();
    isCalm(end);
    assert.equal(log.at(-1), 'download');
    assert.equal(await driver!.install(), false);
  }
  during = undefined;

  // It ends once everything is here, before anybody looks again.
  const end = Date.now() + 60_000;
  answer = () => offer(end);
  assert.equal((await look()).is, 'ready');
  assert.equal(driver!.read().available, '48');
  t.mock.timers.setTime(end);
  isCalm(end);
  idle = 120;
  assert.equal(await driver!.install(), false);
  resume!();
  await settled();
  isCalm(end);
  assert.doesNotMatch(log.join(' '), /prepare|quit/);

  // A new offer counts at once.
  const next = Date.now() + HOUR;
  idle = 0;
  answer = () => offer(next);
  const news = await look();
  assert.deepEqual([news.is, news.available], ['ready', '48']);
  assert.equal(news.offerEndedAt, undefined);

  // A press has decided it, also while the person goes on using the app.
  assert.doesNotMatch(log.join(' '), /quit/);
  resume!();
  await settled();
  assert.doesNotMatch(log.join(' '), /quit/);
  assert.equal(stays.last, 'used');
  assert.equal(await driver!.install(), false);
  assert.equal(log.at(-1), 'quit');
  isSounding = true;
  assert.equal(await driver!.install(), false);
  assert.equal(stays.last, 'sound');
  assert.equal(log.filter((one) => one === 'quit').length, 1);
  isSounding = false;

  // Whoever quits has quit, whatever the update does and the mouse too.
  save(root, 'switches', {
    ...OFF,
    autoDownload: true,
    autoStage: true,
    onQuit: true,
  });
  assert.equal((await look()).is, 'ready');
  let held = 0;
  quits({ preventDefault: () => void (held += 1) });
  await settled();
  assert.equal(held, 1);
  assert.deepEqual(log.slice(-4), ['hidden', 'prepare', 'quit', 'plain quit']);
  // It is asking something, so it has to be seen again.
  await delay(1_600);
  assert.equal(log.at(-1), 'shown');

  // Put off, it holds nobody who quits, and only a press tries at once.
  fake.isPutOff = true;
  log.length = 0;
  quits({ preventDefault() {} });
  await settled();
  assert.deepEqual(log, ['hidden', 'plain quit']);
  await delay(1_600);
  assert.equal(await driver!.install(), false);
  assert.equal(log.at(-1), 'quit');
  fake.isPutOff = false;

  // One that was tried here is neither offered again nor called the newest.
  writeFileSync(join(folder, 'attempted'), '48', { mode: 0o600 });
  for (const [outcome, why] of [
    [null, 'skipped'],
    ['rollback', 'skipped'],
    ['refused', 'refused'],
  ] as const) {
    if (outcome)
      writeFileSync(join(folder, 'outcome.json'), JSON.stringify({ outcome }), {
        mode: 0o600,
      });
    const { is, failed, canRetry, ...news } = await look();
    assert.deepEqual(
      [is, failed, news.why, news.available, canRetry],
      ['failed', 'install', why, null, false]
    );
  }
  for (const line of said) assert.doesNotMatch(line, /path|key|example/);
});
