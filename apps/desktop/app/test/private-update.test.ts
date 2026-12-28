import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KeptText } from '../src/main/chat/kept-text.ts';
import { awaitStartup } from '../src/main/private-update/startup.ts';
import { READER, withAgent } from '../src/main/private-update/github.ts';
import { HELPER } from '../src/main/private-update/helper.ts';
import {
  compatible,
  ID,
  NAME,
  OFF,
  pin,
  PRODUCT,
  requirement,
  switches,
} from '../src/main/private-update/policy.ts';
import { offer, preferences } from '../src/main/private-update/stage.ts';

const expected = pin(
  {
    build: '101',
    arch: 'arm64',
    cdHash: 'a'.repeat(40),
    sha256: 'b'.repeat(64),
  },
  'arm64'
);
const old = {
  CFBundleIdentifier: ID,
  CFBundleExecutable: PRODUCT,
  TuturuuuBuild: '99',
  TuturuuuStoreFormats: '1 2',
  LumenDataFormat: '23',
};
const next = { ...old, TuturuuuBuild: '101' };

test('strictly higher signed build, same formats, native slice and Canary only', () => {
  compatible(old, next, expected);
  for (const change of [
    { CFBundleIdentifier: ID + '.trial' },
    { CFBundleExecutable: 'Other' },
    { TuturuuuBuild: '102' },
    { TuturuuuBuild: '101.0' },
    { TuturuuuStoreFormats: '1 2 3' },
    { LumenDataFormat: '24' },
  ])
    assert.throws(() => compatible(old, { ...next, ...change }, expected));
  for (const build of ['101', '102', '099', '0', 99, undefined])
    assert.throws(() =>
      compatible({ ...old, TuturuuuBuild: build }, next, expected)
    );
  for (const change of [
    { arch: 'x64' },
    { cdHash: 'a'.repeat(39) },
    { sha256: null },
    { build: '1e3' },
  ])
    assert.throws(() => pin({ ...expected, ...change }, 'arm64'));
  const rule = requirement(ID, expected.cdHash);
  for (const clause of [
    'anchor apple generic',
    'identifier "com.tuturuuu.desktop.canary"',
    '1.2.840.113635.100.6.2.6',
    '1.2.840.113635.100.6.1.13',
    'subject.OU] = "8H6TTBD6T8"',
    'cdhash H"' + expected.cdHash + '"',
  ])
    assert.ok(rule.includes(clause));
});

function fresh(t: test.TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'private-update-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

test(
  'switches are independent and malformed or shared records grant nothing',
  { skip: process.platform === 'win32' },
  (t) => {
    const root = fresh(t);
    const path = join(root, 'switches.json');
    assert.deepEqual(preferences(root), OFF);
    for (const key of Object.keys(OFF)) {
      const settings = { ...OFF, [key]: true };
      writeFileSync(path, JSON.stringify(settings), { mode: 0o600 });
      assert.deepEqual(preferences(root), settings);
      assert.deepEqual(switches({ ...settings, [key]: 'true' }), OFF);
    }
    chmodSync(path, 0o644);
    assert.deepEqual(preferences(root), OFF);
    const incoming = join(root, 'incoming');
    mkdirSync(incoming, { mode: 0o700 });
    const manifest = join(incoming, 'manifest.json');
    symlinkSync(path, manifest);
    assert.throws(() => offer(root, old));
    rmSync(manifest);
    writeFileSync(manifest, '{"build":', { mode: 0o600 });
    assert.throws(() => offer(root, old));
    writeFileSync(
      manifest,
      JSON.stringify({ ...expected, arch: process.arch })
    );
    assert.equal(offer(root, old)?.build, '101');
    assert.equal(offer(root, next), undefined);
  }
);

test('another chat can hold unsent text even after the visible chat was cleared', async () => {
  const texts = new KeptText({ person: () => null, isOpen: () => true });
  const { whose } = await texts.read('project', null);
  await texts.keep(whose, 'project', 'other', 'one');
  await texts.keep(whose, 'project', null, 'two');
  await texts.keep(whose, 'project', null, '');
  assert.equal(texts.hasUnsent, true);
  await texts.keep(whose, 'project', 'other', '');
  assert.equal(texts.hasUnsent, false);
});

// Real same-volume macOS exchange on empty fixtures. Fake only the system
// trust results, process lifecycle and clock. No app or installer is run.
const harness = String.raw`
require 'open3'
def system(*args)
  raise unless args.first == '/usr/bin/codesign'
  !(ENV['CASE'] == 'signature' && args.last == ARGV[1])
end
def Open3.capture3(*args)
  if args.first == '/bin/ps'
    status = Object.new
    def status.success?; ENV['CASE'] != 'inventory failed'; end
    return [['reopened', 'offline reopened'].include?(ENV['CASE']) ? ARGV[0] + '/Contents/MacOS/Tuturuuu (Canary)' : 'other', '', status]
  end
  if args.first == '/usr/bin/ssh-add'
    raise unless args[1..3] == ['-t', '240', '-'] && ENV['SSH_AUTH_SOCK']
    raise unless args.last.fetch(:stdin_data).include?('U1lOVEhFVElD')
    status = Object.new
    def status.success?; true; end
    return ['', '', status]
  end
  if args.first == '/usr/bin/ruby'
    raise unless args[0..4] == ARGV.drop(12) && ENV['SSH_AUTH_SOCK']
    raise unless args.last == 'a' * 40 && args[-3] == 'tip'
    raise if ENV['CASE'].start_with?('offline')
    status = Object.new
    def status.success?; true; end
    tip = ENV['CASE'] == 'withdrawn' ? 'b' : 'a'
    return [tip * 40 + "\n", '', status]
  end
  raise unless args.first == '/usr/sbin/spctl'
  source = (ENV['CASE'] == 'trust' && args.last == ARGV[1]) ? 'Rejected' : 'Notarized Developer ID'
  status = Object.new
  def status.success?; true; end
  ['', 'source=' + source, status]
end
# Skip only the helper's polling delays. Timeout needs real sleep on its thread.
def self.sleep(*); end
def Process.kill(*); raise Errno::ESRCH; end
def Process.waitpid(*); ENV['CASE'] == 'crash' ? 42 : nil; end
def Process.spawn(env, *)
  if env.empty?
    File.write(File.join(File.dirname(ARGV[1]), 'fallback'), 'spawn')
    return 43
  end
  raise if ENV['CASE'] == 'launch'
  if ['healthy', 'wrong pid'].include?(ENV['CASE'])
    text = ENV['CASE'] == 'healthy' ? '42:101' : '43:101'
    File.write(File.join(File.dirname(ARGV[1]), 'healthy-' + ARGV[3]), text)
  end
  42
end
`;

for (const outcome of [
  'cancel',
  'signature',
  'trust',
  'checksum',
  'revoked',
  'withdrawn',
  'expired',
  'offline',
  'offline reopened',
  'inventory failed',
  'reopened',
  'launch',
  'crash',
  'timeout',
  'wrong pid',
  'healthy',
]) {
  test(
    'private update exchange and recovery: ' + outcome,
    { skip: process.platform !== 'darwin' },
    (t) => {
      const root = fresh(t);
      const folder = join(root, 'stage');
      const live = join(root, NAME);
      const staged = join(folder, NAME);
      mkdirSync(live);
      mkdirSync(join(staged, 'Contents/_CodeSignature'), { recursive: true });
      writeFileSync(join(live, 'marker'), 'old');
      writeFileSync(join(staged, 'marker'), 'next');
      writeFileSync(
        join(staged, 'Contents/_CodeSignature/CodeResources'),
        'sealed'
      );
      const sha = createHash('sha256')
        .update(outcome === 'checksum' ? 'other' : 'sealed')
        .digest('hex');
      const settings = JSON.stringify({ ...OFF, autoInstall: true });
      writeFileSync(
        join(root, 'switches.json'),
        outcome === 'revoked' ? JSON.stringify(OFF) : settings,
        { mode: 0o600 }
      );
      const result = spawnSync(
        '/usr/bin/ssh-agent',
        [
          ...withAgent(HELPER, 240).map((arg, index) =>
            index === 5 ? harness + arg : arg
          ),
          live,
          staged,
          '1',
          'nonce',
          'old',
          'new',
          'engine',
          sha,
          '101',
          settings,
          '99',
          JSON.stringify({
            repository: 'example/owner',
            hostKey: 'test',
            tip: 'a'.repeat(40),
            expires: outcome === 'expired' ? 0 : Date.now() + 60_000,
          }),
          ...READER,
        ],
        {
          env: {
            CASE: outcome,
            KEY_TTL: '240',
            PATH: '/usr/bin:/bin',
            // ssh-agent adds an unpredictable socket suffix under TMPDIR.
            TMPDIR: tmpdir(),
          },
          encoding: 'utf8',
          input:
            Buffer.from(
              '-----BEGIN OPENSSH PRIVATE KEY-----\nU1lOVEhFVElD\n-----END OPENSSH PRIVATE KEY-----\n'
            ).toString('base64') +
            '\n' +
            (outcome === 'cancel' ? '' : 'Y'),
          timeout: 10_000,
        }
      );
      assert.equal(
        existsSync(join(folder, 'fallback')),
        [
          'signature',
          'trust',
          'checksum',
          'revoked',
          'launch',
          'withdrawn',
          'expired',
          'offline',
          'crash',
        ].includes(outcome)
      );
      const confirmed = join(folder, 'installed.json');
      assert.equal(existsSync(confirmed), outcome === 'healthy');
      if (outcome === 'healthy') {
        assert.deepEqual(JSON.parse(readFileSync(confirmed, 'utf8')), {
          build: '101',
          sha256: sha,
        });
      }
      assert.equal(result.stdout, 'ready\n', result.stderr);
      assert.equal(
        result.status,
        [
          'signature',
          'trust',
          'checksum',
          'revoked',
          'launch',
          'withdrawn',
          'expired',
          'offline',
          'offline reopened',
          'inventory failed',
          'reopened',
        ].includes(outcome)
          ? 1
          : 0,
        result.stderr
      );
      assert.equal(
        readFileSync(join(live, 'marker'), 'utf8'),
        outcome === 'healthy' ? 'next' : 'old'
      );
      assert.equal(
        readFileSync(join(staged, 'marker'), 'utf8'),
        outcome === 'healthy' ? 'old' : 'next'
      );
      assert.equal(existsSync(join(folder, 'attempted')), outcome !== 'cancel');
      if (outcome !== 'cancel') {
        assert.deepEqual(
          JSON.parse(readFileSync(join(folder, 'outcome.json'), 'utf8')),
          {
            before: '99',
            after: '101',
            outcome:
              outcome === 'healthy'
                ? 'healthy'
                : ['launch', 'crash', 'timeout', 'wrong pid'].includes(outcome)
                  ? 'rollback'
                  : 'deferred',
          }
        );
      }
    }
  );
}

test('startup retries within the original launch window and ignores late receipts', async () => {
  let elapsed = 20_000;
  const now = () => elapsed;
  const advance = async (ms: number) => {
    elapsed += ms;
  };
  assert.equal(
    await awaitStartup(async () => elapsed >= 56_000, now, advance),
    true
  );
  assert.equal(elapsed, 56_000);
  assert.equal(await awaitStartup(async () => false, now, advance), false);
  assert.equal(elapsed, 85_000);
  elapsed = 84_000;
  assert.equal(
    await awaitStartup(
      async () => {
        elapsed += 2000;
        return true;
      },
      now,
      advance
    ),
    false
  );
});
