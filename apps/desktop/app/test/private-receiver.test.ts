import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { setImmediate as turn } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  approved,
  CHUNK,
  eligible,
} from '../src/main/private-update/approval.ts';
import {
  ACCESS,
  LOAD_AGENT,
  type Offer,
  ownerFeed,
} from '../src/main/private-update/github.ts';
import {
  ID,
  NAME,
  OFF,
  PRODUCT,
  switches,
} from '../src/main/private-update/policy.ts';
import {
  cache,
  receive,
  received,
  type Source,
} from '../src/main/private-update/receive.ts';
import { items, overdue, save } from '../src/main/private-update/settings.ts';
import { preferences } from '../src/main/private-update/stage.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const cipher = 'encrypted bytes';
const zip = 'zip bytes';
const before = {
  CFBundleIdentifier: ID,
  CFBundleExecutable: PRODUCT,
  TuturuuuBuild: '47',
  TuturuuuStoreFormats: '1 2',
  LumenDataFormat: '23',
};
const now = Date.now();
const offer: Offer = {
  authority: {
    tip: 'a'.repeat(40),
    expires: now + 3600000,
    repository: 'example/owner',
    hostKey: 'fixture',
  },
  record: {
    schema: 1,
    audience: 'owner',
    channel: 'desktop-canary',
    target: 'darwin-arm64',
    source: 'b'.repeat(40),
    minimumBuild: '47',
    expires: now + 3600000,
    size: zip.length,
    archive: hash(zip),
    pin: {
      build: '48',
      arch: 'arm64',
      cdHash: 'c'.repeat(40),
      sha256: hash('sealed'),
    },
    cipher: {
      size: cipher.length,
      sha256: hash(cipher),
      chunks: [hash(cipher)],
    },
  },
};

function readOffer(change: object, arch = 'arm64', at = now) {
  const bytes = Buffer.from(JSON.stringify({ ...offer.record, ...change }));
  return approved(bytes, sign(null, bytes, privateKey), pem, arch, at);
}

test('only an approved owner offer for this device and installed build is eligible', () => {
  const ok = readOffer({});
  assert.deepEqual(ok, offer.record);
  assert.ok(eligible(ok, '47'));
  assert.throws(() => eligible(ok, '46'));
  assert.equal(eligible(ok, '48'), false);
  assert.equal(eligible(ok, '49'), false);
  assert.throws(() => readOffer({}, 'x64'));
  assert.throws(() => readOffer({}, 'arm64', ok.expires));
  const bytes = Buffer.from(JSON.stringify(ok));
  const signature = sign(null, bytes, privateKey);
  bytes[4] = 0;
  assert.throws(() => approved(bytes, signature, pem, 'arm64', now));
  for (const change of [
    { expires: now + 86400001 },
    { schema: 2 },
    { audience: 'team' },
    { channel: 'stable' },
    { target: 'linux-arm64' },
    { minimumBuild: '48' },
    { source: 'HEAD' },
    { pin: { ...ok.pin, arch: 'x64' } },
    { size: 0 },
    { cipher: { ...ok.cipher, size: CHUNK + 1 } },
    { cipher: { ...ok.cipher, chunks: ['../x'] } },
    { unchecked: true },
  ])
    assert.throws(() => readOffer(change));
});

function rootFor(t: test.TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'owner-receive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('Canary shows only successful check times in the selected language', (t) => {
  const root = rootFor(t);
  const label = (vi: boolean) => {
    const menu = items(root, vi, false, () => {})[0]!;
    assert.ok(Array.isArray(menu.submenu));
    const status = menu.submenu.at(-1);
    assert.equal(status?.enabled, false);
    return status?.label;
  };
  save(root, 'switches', OFF);
  assert.equal(label(false), 'Never checked');
  assert.equal(label(true), 'Chưa từng kiểm tra');
  const last = now - 4 * 86400000;
  save(root, 'checked', last);
  const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
  assert.equal(
    label(false),
    'Last successful check: ' + new Date(last).toLocaleString('en-US', options)
  );
  assert.equal(
    label(true),
    'Lần kiểm tra thành công gần nhất: ' +
      new Date(last).toLocaleString('vi-VN', options)
  );
  save(root, 'checked', now + 86400000);
  assert.equal(label(false), 'Last successful check unknown');
  writeFileSync(join(root, 'checked.json'), 'broken');
  assert.equal(label(true), 'Không rõ lần kiểm tra thành công gần nhất');
});

test('no activation by default or by legacy switches, and stale checks are visible in both languages', (t) => {
  const root = rootFor(t);
  assert.equal(ownerFeed(), null);
  assert.deepEqual(
    switches({ prompt: false, autoStage: true, autoInstall: true }),
    OFF
  );
  const prefs = { ...OFF, autoDownload: true };
  save(root, 'switches', prefs);
  assert.deepEqual(preferences(root), prefs);
  save(root, 'checked', now - 3 * 86400000);
  assert.ok(overdue(root, now));
  for (const vi of [true, false]) {
    const menu = items(root, vi, false, () => {})[0]!;
    assert.equal(menu.label, vi ? 'Cập nhật Canary' : 'Canary Updates');
    assert.ok(Array.isArray(menu.submenu));
    assert.equal(menu.submenu[0]?.enabled, false);
    assert.equal(menu.submenu[1]?.checked, true);
    assert.equal(menu.submenu[2]?.checked, false);
  }
  save(root, 'checked', now);
  assert.equal(overdue(root, now), false);
});

for (const outcome of [
  'accepted',
  'withdrawn',
  'replaced',
  'short',
  'cipher',
  'chunk',
  'plaintext',
  'identity',
  'revoked',
  'stop during download',
  'expired',
  'extra',
]) {
  test('private download and preparation: ' + outcome, async (t) => {
    const root = rootFor(t);
    const target = structuredClone(offer);
    if (outcome === 'cipher') target.record.cipher.sha256 = hash('other');
    if (outcome === 'chunk') target.record.cipher.chunks = [hash('other')];
    let active = true;
    const calls: string[] = [];
    const source: Source = {
      async download(dir) {
        calls.push('download');
        if (outcome === 'stop during download') active = false;
        writeFileSync(join(dir, '0'), outcome === 'short' ? '' : cipher);
        return outcome === 'replaced' ? 'x'.repeat(40) : target.authority.tip;
      },
      async decrypt(_cipher, path) {
        calls.push('decrypt');
        writeFileSync(path, outcome === 'plaintext' ? 'bad bytes' : zip);
      },
      async unpack(_zip, ready) {
        calls.push('unpack');
        mkdirSync(join(ready, NAME));
        if (outcome === 'extra') mkdirSync(join(ready, 'other'));
      },
      async assess(path, pin) {
        calls.push('assess');
        assert.ok(path.endsWith(NAME));
        assert.deepEqual(pin, offer.record.pin);
        return {
          ...before,
          TuturuuuBuild: outcome === 'identity' ? '49' : '48',
        };
      },
      async confirm(authority) {
        calls.push('confirm');
        assert.equal(authority.tip, offer.authority.tip);
        if (outcome === 'withdrawn') throw new Error('withdrawn');
        if (outcome === 'expired') target.record.expires = 0;
        if (outcome === 'revoked') active = false;
      },
    };
    const told: number[] = [];
    const run = () =>
      receive(
        root,
        before,
        target,
        () => active,
        source,
        ({ done }) => {
          told.push(done);
          // Nothing that the display does may end an update.
          throw new Error('display');
        }
      );
    if (outcome === 'accepted') {
      await run();
      assert.equal(received(root, target.record.pin), true);
      assert.ok(existsSync(join(cache(root, target.record.pin), NAME)));
      await run();
      assert.deepEqual(calls, [
        'download',
        'decrypt',
        'unpack',
        'assess',
        'confirm',
      ]);
      assert.deepEqual(told, [0, cipher.length]);
    } else {
      await assert.rejects(run());
      assert.deepEqual(readdirSync(root), []);
      assert.equal(calls[0], 'download');
      if (
        [
          'short',
          'cipher',
          'chunk',
          'replaced',
          'stop during download',
        ].includes(outcome)
      ) {
        assert.deepEqual(calls, ['download']);
        // Never whole before every checksum was right.
        assert.deepEqual(told, [0]);
      }
      if (outcome === 'plaintext')
        assert.deepEqual(calls, ['download', 'decrypt']);
      if (['withdrawn', 'revoked', 'expired'].includes(outcome))
        assert.equal(calls.at(-1), 'confirm');
    }
  });
}

test('startup, busy deferral, overdue wake, offline and final veto before a healthy idle quit', async (t) => {
  const home = rootFor(t);
  const root = join(home, 'Updates');
  const folder = join(root, 'stage-' + offer.record.pin.cdHash);
  const on = { ...OFF, autoDownload: true, autoStage: true, autoInstall: true };
  save(root, 'switches', on);
  let blocked: false | 'draft' = 'draft';
  let idle = 120;
  let veto = true;
  let offline = false;
  let call = false;
  let first: (() => void) | undefined;
  let resume: (() => void) | undefined;
  let quit: (() => void) | undefined;
  const log: string[] = [];
  const desk = { ready: () => true, healthy: async () => true };
  const window = {
    window: { isDestroyed: () => false },
    planner: desk,
    canQuitForUpdate: () => true,
    quitForUpdate(arm: () => boolean) {
      if (veto) save(root, 'switches', OFF);
      if (arm()) log.push('armed');
    },
  };
  const fake = {
    quietFor: (seconds: number) => idle >= seconds,
    app: {
      isPackaged: true,
      commandLine: { hasSwitch: () => false },
      getPath: () => home,
      once(_event: string, fn: () => void) {
        quit = fn;
      },
    },
    BaseWindow: { getAllWindows: () => [window.window] },
    net: { isOnline: () => true },
    powerMonitor: {
      getSystemIdleTime: () => 0,
      on(_event: string, fn: () => void) {
        resume = fn;
      },
    },
    webContents: {
      getAllWebContents: () => [
        {
          isDestroyed: () => false,
          getURL: () => (call ? 'meeting' : 'home'),
          isCurrentlyAudible: () => false,
        },
      ],
    },
    latest() {
      log.push('latest');
      if (offline) throw new Error('offline');
      const expires = Date.now() + 3600000;
      return {
        authority: { ...offer.authority, expires },
        record: { ...offer.record, expires },
      };
    },
    stillOffered() {
      log.push('confirm');
      if (offline) throw new Error('offline');
    },
    verify: (_path: string, pin?: object) =>
      pin ? { ...before, TuturuuuBuild: '48' } : before,
    preferences,
    read: () => offer.record.pin,
    slot: () => folder,
    stage() {
      mkdirSync(folder, { mode: 0o700 });
      log.push('stage');
    },
    receive: () => log.push('download'),
    prepare: () => ({
      ready: () => true,
      commit: () => log.push('commit'),
      cancel: () => log.push('cancel'),
    }),
  };
  Object.assign(globalThis, { receiverFixture: fake });
  const restore = ['arch', 'platform', 'execPath'].map(
    (key) => [key, Object.getOwnPropertyDescriptor(process, key)!] as const
  );
  t.after(() => {
    for (const [key, descriptor] of restore)
      Object.defineProperty(process, key, descriptor);
    Reflect.deleteProperty(globalThis, 'receiverFixture');
  });
  Object.defineProperties(process, {
    arch: { value: 'arm64' },
    platform: { value: 'darwin' },
    execPath: {
      value: join(home, 'Applications', NAME, 'Contents/MacOS', PRODUCT),
    },
  });

  const overrides: Record<string, string> = {
    '../update-activity.ts':
      'export const activity={quietFor:seconds=>receiverFixture.quietFor(seconds)}',
    electron:
      'export const {app, BaseWindow, powerMonitor, webContents, dialog, net}=receiverFixture',
    '../../shared/news/entries.ts': "export const CHANNEL='canary'",
    '../config.ts': "export const BUNDLE_ID='com.tuturuuu.desktop.canary'",
    '../language.ts': "export const appLanguage=()=> 'en'",
    '../lock/state.ts':
      'export const isLocked=()=>false, hasQuestion=isLocked, whileOpen=null',
    '../permissions.ts': "export const isMeetPage=url=>url==='meeting'",
    './github.ts':
      'export const {latest,stillOffered}=receiverFixture, ownerFeed=()=>({})',
    './receive.ts':
      'export const {receive}=receiverFixture, source=()=>({}), received=()=>true, cache=()=>null',
    './stage.ts':
      "export const {slot,stage,verify,preferences,read}=receiverFixture, info=verify, directory=()=>{}, codeHash=()=> 'old'",
    './helper.ts':
      'export const {prepare}=receiverFixture,receipt=null,STAYED="STAYED"',
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const code = overrides[specifier];
      if (!code || !context.parentURL?.endsWith('/private-update/start.ts'))
        return next(specifier, context);
      return {
        url: 'data:text/javascript,' + encodeURIComponent(code),
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  t.after(() => hooks.deregister());
  const { privateUpdates } =
    await import('../src/main/private-update/start.ts');
  t.mock.timers.enable({ apis: ['Date'], now });
  t.mock.method(globalThis, 'setTimeout', (fn: () => void) => {
    first = fn;
    return { unref() {} };
  });
  t.mock.method(globalThis, 'setInterval', () => ({ unref() {} }));
  privateUpdates(true, {
    current: () =>
      window as unknown as import('../src/main/app-window.ts').AppWindow,
    menu() {},
    blocked: () => blocked,
    refused: async () => null,
  });
  assert.ok(first);
  first();
  await turn();
  assert.deepEqual(log, ['latest', 'download', 'stage']);
  assert.ok(resume);
  blocked = false;
  call = true;
  resume();
  await turn();
  call = false;
  idle = 59;
  resume();
  await turn();
  assert.equal(log.length, 3);
  idle = 120;
  offline = true;
  resume();
  await turn();
  assert.deepEqual(log.slice(3), ['confirm']);
  offline = false;
  resume();
  await turn();
  assert.equal(log.length, 4);
  t.mock.timers.setTime(now + 14 * 60000);
  resume();
  await turn();
  assert.equal(log.length, 4);
  offline = true;
  t.mock.timers.setTime(now + 16 * 60000);
  resume();
  await turn();
  assert.deepEqual(log.slice(4), ['latest']);
  offline = false;
  t.mock.timers.setTime(now + 30 * 60000);
  resume();
  await turn();
  assert.equal(log.length, 5);
  t.mock.timers.setTime(now + 32 * 60000);
  resume();
  await turn();
  assert.deepEqual(log.slice(5), ['latest', 'download', 'confirm', 'cancel']);
  assert.equal(Boolean(quit), false);
  save(root, 'switches', on);
  veto = false;
  resume();
  await turn();
  assert.equal(log.at(-1), 'armed');
  assert.ok(quit);
  quit();
  assert.equal(log.at(-1), 'commit');
});

// Exercise transport argument construction, path bounds and branch binding.
// Neither system nor Open3 may run an external command in these fixtures.
const transport = String.raw`
require 'base64'
require 'open3'
def Open3.capture3(*args)
  status = Object.new
  def status.success?; true; end
  value = case args.first
  when '/usr/bin/ssh-add'
    raise unless args.last[:stdin_data].lines[1].chomp == 'Zml4dHVyZQ=='
    ''
  when '/usr/bin/git'
    if args.include?('ls-remote')
      raise unless args.last == 'refs/heads/main'
      raise unless ENV['GIT_SSH_COMMAND'].include?('StrictHostKeyChecking=yes')
      'a' * 40 + "\trefs/heads/main\n"
    elsif args.include?('rev-parse')
      'a' * 40
    elsif args.include?('cat-file')
      '1'
    else
      raise
    end
  else
    raise
  end
  [value, '', status]
end
def system(*args)
  raise unless args.first == '/usr/bin/git'
  if args.include?('clone')
    raise unless args.include?('--filter=blob:none') && args.include?('--bare')
  else
    raise unless args[-2].start_with?('a' * 40 + ':')
    args.last[:out].write('x')
  end
  true
end
`;

test(
  'transport reads only main, rejects a replaced tip, and names the final short chunk',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const root = rootFor(t);
    const tip = 'a'.repeat(40);
    const run = (...args: string[]) =>
      spawnSync(
        '/usr/bin/ruby',
        [
          '--disable-gems',
          '-e',
          transport + LOAD_AGENT + ACCESS,
          '--',
          'example/owner',
          'ssh-ed25519 ' + 'b'.repeat(68),
          ...args,
        ],
        {
          encoding: 'utf8',
          env: { LC_ALL: 'C', KEY_TTL: '35' },
          input:
            Buffer.from(
              [
                '-----BEGIN OPENSSH',
                'PRIVATE KEY-----\nZml4dHVyZQ==\n-----END OPENSSH',
                'PRIVATE KEY-----\n',
              ].join(' ')
            ).toString('base64') + '\n',
          timeout: 10000,
        }
      );
    const read = run('offer', root);
    assert.equal(read.status, 0, read.stderr);
    assert.equal(read.stdout, tip + '\n');
    assert.deepEqual(readdirSync(root).sort(), ['offer.json', 'offer.sig']);
    const old = run('tip', root, 'b'.repeat(40));
    assert.equal(old.status, 1, old.stderr);
    const chunks = run('chunks', root, tip, 'c'.repeat(64), String(CHUNK + 1));
    assert.equal(chunks.status, 0, chunks.stderr);
    assert.deepEqual(readdirSync(root).sort(), [
      '0',
      '1',
      'offer.json',
      'offer.sig',
      'place',
    ]);
  }
);

test('a signed offer must still be the feed tip after verification', async (t) => {
  const root = rootFor(t);
  const arch = Object.getOwnPropertyDescriptor(process, 'arch')!;
  const calls: string[] = [];
  const secrets: Buffer[] = [];
  let moved = true;
  const fixture = {
    deviceRead(kind: string) {
      assert.equal(kind, 'github-read');
      const bytes = Buffer.from('synthetic pipe input');
      secrets.push(bytes);
      return bytes;
    },
    execFile(
      program: string,
      args: string[],
      _options: unknown,
      finish: (err: null, output: string) => void
    ) {
      assert.equal(program, '/usr/bin/ssh-agent');
      assert.ok(!args.join(' ').includes('synthetic pipe input'));
      const at = args.indexOf(offer.authority.repository);
      const mode = args[at + 2]!;
      calls.push(mode);
      if (mode === 'offer') {
        const dir = args[at + 3]!;
        const bytes = Buffer.from(JSON.stringify(offer.record));
        writeFileSync(join(dir, 'offer.json'), bytes);
        writeFileSync(join(dir, 'offer.sig'), sign(null, bytes, privateKey));
      } else {
        assert.equal(mode, 'tip');
        assert.equal(args.at(-1), offer.authority.tip);
      }
      return {
        stdin: {
          on() {},
          write(value: Buffer | string, done?: () => void) {
            if (Buffer.isBuffer(value))
              assert.equal(value.toString(), 'synthetic pipe input');
            else assert.equal(value, '\n');
            done?.();
          },
          end() {
            finish(
              null,
              (mode === 'tip' && moved ? 'b'.repeat(40) : offer.authority.tip) +
                '\n'
            );
          },
        },
      };
    },
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (!context.parentURL?.endsWith('github.ts?fixture'))
        return next(specifier, context);
      const code =
        specifier === './device.ts'
          ? 'export const {deviceRead, decryptDevice}=globalThis.tipFixture'
          : specifier === 'node:child_process'
            ? 'export const {execFile}=globalThis.tipFixture'
            : null;
      if (!code) return next(specifier, context);
      return {
        url: 'data:text/javascript,' + encodeURIComponent(code),
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  t.after(() => {
    hooks.deregister();
    Object.defineProperty(process, 'arch', arch);
    Reflect.deleteProperty(globalThis, 'tipFixture');
  });
  Object.assign(globalThis, { tipFixture: fixture });
  Object.defineProperty(process, 'arch', { value: 'arm64' });
  const { latest } = await import(
    new URL('../src/main/private-update/github.ts?fixture', import.meta.url)
      .href
  );
  const feed = { ...offer.authority, approvalPem: pem, ageSha256: hash('age') };
  await assert.rejects(latest(root, feed));
  moved = false;
  assert.deepEqual(await latest(root, feed), offer);
  assert.deepEqual(calls, ['offer', 'tip', 'offer', 'tip']);
  assert.equal(secrets.length, 4);
  assert.ok(secrets.every((bytes) => bytes.every((byte) => byte === 0)));
  assert.deepEqual(readdirSync(root), []);
});

test('only explicit quit consent schedules an install on exit', async () => {
  const { choice, selected } =
    await import('../src/main/private-update/choices.ts');
  for (const when of ['idle', 'ask', 'quit'] as const) {
    const prefs = choice({ auto: true, when });
    assert.equal(selected(switches(prefs)), when);
    assert.deepEqual(choice({ auto: false, when }), OFF);
  }
  const staged = { ...OFF, autoDownload: true, autoStage: true };
  assert.equal(selected(switches(staged)), null);
  for (const invalid of [
    { onQuit: false },
    { onQuit: true, prompt: true },
    { onQuit: true, autoDownload: false },
    { onQuit: true, autoInstall: true },
    { onQuit: true, unexpected: true },
  ]) {
    assert.deepEqual(switches({ ...staged, ...invalid }), OFF);
  }
});
