import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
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
import { isPutOff } from '../src/main/private-update/recover.ts';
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

// Real same-volume macOS exchange on empty fixtures with real download marks.
// Fake only the system trust results, process lifecycle and clock. No app or
// installer is run.
const harness = String.raw`
require 'open3'
REAL = Open3.method(:capture3)
def system(*args)
  raise unless args.first == '/usr/bin/codesign'
  if ENV['CASE'] == 'changed after' && args.last == ARGV[1]
    $asked = $asked.to_i + 1
    return $asked == 1
  end
  !(ENV['CASE'] == 'signature' && args.last == ARGV[1])
end
def Open3.capture3(*args)
  if args.first == '/bin/ps'
    status = Object.new
    isWide = args.last != 'comm='
    $isWide = isWide
    def status.success?; $isWide || ENV['CASE'] != 'inventory failed'; end
    # Before the app quits, only its own processes are there.
    $looks = $looks.to_i + 1
    app = ['reopened', 'offline reopened'].include?(ENV['CASE']) && $looks > 1
    # It finds the helper at work, and quits again by itself.
    app ||= ENV['CASE'] == 'makes way' && $looks.between?(2, 5)
    file = app ? ARGV[0] + '/Contents/MacOS/Tuturuuu (Canary)' : 'other'
    return [isWide ? "9 1 #{Process.uid} #{file}\n" : file, '', status]
  end
  if args.first == '/usr/bin/find'
    raise unless args[2..3] == ['-xattrname', 'com.apple.quarantine']
    stays = { 'mark stays' => ARGV[1], 'mark again' => ARGV[0] }[ENV['CASE']]
    return REAL.call(*args) unless stays == args[1] || ENV['CASE'] == 'mark unknown'
    status = Object.new
    def status.success?; ENV['CASE'] != 'mark unknown'; end
    return [stays ? stays + "\n" : '', '', status]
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
# A hung trial runs for a while after the ninety seconds, and then ends. As long
# as it runs, the files under it must be the ones it was started from.
def Process.waitpid(*)
  return 42 if ENV['CASE'] == 'crash'
  $polls = $polls.to_i + 1
  raise unless File.read(File.join(ARGV[0], 'marker')) == 'next'
  if ENV['CASE'] == 'late' && $polls == 400
    File.write(File.join(File.dirname(ARGV[1]), 'healthy-' + ARGV[3]), '42:101')
  end
  return nil if $polls < 500
  system_true = ENV['CASE'] == 'timeout'
  real = Process.fork { exit!(system_true ? 0 : 1) }
  Process.wait(real)
  42
end
# What macOS says about the file that runs as this process.
module Located
  def call(*args)
    return super unless args.length == 3 && args[0] == 42
    path = ENV['CASE'] == 'moved' ? '/private/var/folders/x/AppTranslocation/Tuturuuu' : ARGV[0] + '/Contents/MacOS/Tuturuuu (Canary)'
    args[1][0, path.bytesize] = path
    path.bytesize
  end
end
require 'fiddle'
Fiddle::Function.prepend(Located)
def Process.spawn(env, *)
  if env.empty?
    File.write(File.join(File.dirname(ARGV[1]), 'fallback'), 'spawn')
    return 43
  end
  raise if ENV['CASE'] == 'launch'
  if ['healthy', 'makes way', 'moved', 'wrong pid'].include?(ENV['CASE'])
    text = ENV['CASE'] == 'wrong pid' ? '43:101' : '42:101'
    File.write(File.join(File.dirname(ARGV[1]), 'healthy-' + ARGV[3]), text)
  end
  42
end
`;

const MARK = 'com.apple.quarantine';
/** Each name in this folder, or this link itself, that has the mark. */
const marksIn = (path: string) =>
  execFileSync('/usr/bin/find', [path, '-xattrname', MARK], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean).length;
const attribute = (path: string, name: string) =>
  spawnSync('/usr/bin/xattr', ['-p', name, path], {
    encoding: 'utf8',
  }).stdout.trim();
const FLAGS = '0081;00000000;Tuturuuu;';

/** Nothing takes the mark off before the offer is confirmed. */
const KEEPS_MARK = [
  ...['cancel', 'signature', 'trust', 'checksum', 'withdrawn', 'expired'],
  ...['offline', 'offline reopened', 'reopened', 'inventory failed'],
];
/** Found while the app still runs, so it does not even close. */
const BEFORE = ['signature', 'trust', 'checksum'];
/** Nothing is wrong with the new app, so it waits for the next time. */
const PUT_OFF = [
  ...['revoked', 'withdrawn', 'expired', 'offline', 'offline reopened'],
  ...['inventory failed', 'reopened'],
];
/** The mark can't be taken off as a whole, so the last app opens. */
const MARK_FAULTS = [
  ...['fixed file', 'second name', 'mark stays', 'mark unknown'],
  'changed after',
];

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
  'moved',
  ...MARK_FAULTS,
  'mark again',
  'late',
  'makes way',
  'healthy',
]) {
  const isHealthy = ['healthy', 'late', 'makes way'].includes(outcome);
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
      const outside = join(root, 'outside');
      writeFileSync(outside, 'of somebody else');
      symlinkSync(outside, join(staged, 'link'));
      const marker = join(staged, 'marker');
      const xattr = (...args: string[]) =>
        execFileSync('/usr/bin/xattr', args, { encoding: 'utf8' });
      for (const path of [staged, marker, outside])
        xattr('-w', MARK, FLAGS, path);
      xattr('-w', '-s', MARK, FLAGS, join(staged, 'link'));
      xattr('-w', 'com.example.other', 'stays', marker);
      assert.equal(marksIn(staged), 3);
      const second = join(root, 'second');
      if (outcome === 'second name') linkSync(marker, second);
      if (outcome === 'fixed file')
        execFileSync('/usr/bin/chflags', ['uchg', marker]);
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
      if (outcome === 'fixed file')
        execFileSync('/usr/bin/chflags', ['nouchg', marker]);
      assert.equal(attribute(outside, MARK), FLAGS);
      if (outcome === 'second name')
        assert.equal(attribute(second, MARK), FLAGS);
      const next = isHealthy ? live : staged;
      assert.equal(
        attribute(join(next, 'marker'), 'com.example.other'),
        'stays'
      );
      if (KEEPS_MARK.includes(outcome)) assert.equal(marksIn(staged), 3);
      else if (!['fixed file', 'second name'].includes(outcome))
        assert.equal(marksIn(next), 0);
      assert.equal(
        existsSync(join(folder, 'fallback')),
        [
          'revoked',
          'launch',
          'withdrawn',
          'expired',
          'offline',
          // The files stay as they are, and the person still gets the app.
          'inventory failed',
          'crash',
          ...MARK_FAULTS,
          'mark again',
          // It ended with a fault. After a clean end nothing opens again.
          'wrong pid',
          'moved',
        ].includes(outcome)
      );
      const confirmed = join(folder, 'installed.json');
      assert.equal(existsSync(confirmed), isHealthy);
      if (isHealthy) {
        assert.deepEqual(JSON.parse(readFileSync(confirmed, 'utf8')), {
          build: '101',
          sha256: sha,
        });
      }
      const isBefore = BEFORE.includes(outcome);
      assert.equal(result.stdout, isBefore ? '' : 'ready\n', result.stderr);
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
          ...MARK_FAULTS,
          'mark again',
        ].includes(outcome)
          ? 1
          : 0,
        result.stderr
      );
      assert.equal(
        readFileSync(join(live, 'marker'), 'utf8'),
        isHealthy ? 'next' : 'old'
      );
      assert.equal(
        readFileSync(join(staged, 'marker'), 'utf8'),
        isHealthy ? 'old' : 'next'
      );
      assert.equal(existsSync(join(folder, 'working')), false);
      const isPutOffNow = PUT_OFF.includes(outcome);
      const isTried = !isBefore && !isPutOffNow && outcome !== 'cancel';
      for (const name of ['attempted', 'outcome.json'])
        assert.equal(existsSync(join(folder, name)), isTried);
      assert.equal(existsSync(join(folder, 'deferred.json')), isPutOffNow);
      if (isPutOffNow) {
        const quarter = 15 * 60_000;
        assert.equal(isPutOff(folder), true);
        assert.equal(isPutOff(folder, Date.now() + quarter), false);
      }
      if (isTried) {
        assert.deepEqual(
          JSON.parse(readFileSync(join(folder, 'outcome.json'), 'utf8')),
          {
            before: '99',
            after: '101',
            outcome: isHealthy
              ? 'healthy'
              : [
                    ...['launch', 'crash', 'timeout', 'wrong pid', 'moved'],
                    'mark again',
                  ].includes(outcome)
                ? 'rollback'
                : 'refused',
          }
        );
      }
    }
  );
}

test('startup waits for as long as it takes, also behind a lock', async () => {
  let elapsed = 0;
  const pauses: number[] = [];
  const now = () => elapsed;
  const advance = async (ms: number) => {
    pauses.push(ms);
    elapsed += ms;
  };
  const hour = 60 * 60_000;
  const healthy = async () => elapsed >= hour;
  assert.equal(await awaitStartup(healthy, now, advance), true);
  assert.equal(pauses[0], 10_000);
  assert.equal(pauses[1], 2_000);
  assert.equal(pauses.at(-1), 10_000);
  assert.ok(elapsed >= hour && elapsed < hour + 10_000);
});

test(
  'macOS names the number, the parent, the person and the file',
  { skip: process.platform !== 'darwin' },
  () => {
    const columns = ['-axww', '-o', 'pid=,ppid=,uid=,comm='];
    const { stdout } = spawnSync('/bin/ps', columns, { encoding: 'utf8' });
    const own = stdout
      .split('\n')
      .map((line) => line.trim().split(/ +/))
      .find(([pid]) => pid === String(process.pid));
    assert.deepEqual(own?.slice(1, 3), [
      String(process.ppid),
      String(process.getuid?.()),
    ]);
    assert.match(own?.[3] ?? '', /node/);
  }
);
