import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { READER, withAgent } from '../src/main/private-update/github.ts';
import { HELPER, STAYED } from '../src/main/private-update/helper.ts';
import {
  ID,
  NAME,
  OFF,
  PRODUCT,
  requirement,
} from '../src/main/private-update/policy.ts';
import {
  awaitConfirmed,
  isConfirmed,
  pendingSwap,
  recoverArgs,
} from '../src/main/private-update/recover.ts';

const OLD_HASH = 'c'.repeat(40);
const NEW_HASH = 'f'.repeat(40);
const SEALED = createHash('sha256').update('next').digest('hex');
const NONCE = 'd'.repeat(48);
/** No process has this number on macOS. */
const GONE = 999_999;

// The exchange, the processes, their ends and the lock are the real ones. Only
// what macOS says about signatures is given, and each fault at its exact place.
const world = String.raw`
require 'open3'
require 'fiddle'
require 'fileutils'
FAULT = ENV['FAULT'].to_s
def ok; status = Object.new; def status.success?; true; end; status; end
def system(*args)
  raise unless args.first == '/usr/bin/codesign'
  return false if args.last == ARGV[0] &&
    File.read(File.join(ARGV[0], 'marker')) == FAULT[/refused: (\w+)/, 1]
  if FAULT == 'killed after the exchange' && args.last == ARGV[0] &&
      File.read(File.join(ARGV[0], 'marker')) == 'next'
    Process.kill('KILL', $$)
  end
  true
end
def Open3.capture3(*args)
  case args.first
  when '/bin/ps'
    left = ENV['LEFT'].to_s
    # Something that starts there only after the app was told to quit.
    left = '' if FAULT == 'comes later' && ($looks = $looks.to_i + 1) == 1
    return [left.empty? ? 'other' : left.split(' ', 4).last, '', ok] if args.last == 'comm='
    ["1 0 0 other\n" + left, '', ok]
  when '/usr/bin/find', '/usr/bin/ssh-add'
    Process.kill('KILL', $$) if FAULT == 'killed before the exchange'
    ['', '', ok]
  when '/usr/bin/ruby' then ['a' * 40 + "\n", '', ok]
  when '/usr/sbin/spctl' then ['', 'source=Notarized Developer ID', ok]
  else raise
  end
end
def self.sleep(seconds)
  Process.kill('KILL', $$) if FAULT == 'killed during the trial'
  Kernel.sleep([seconds, 0.1].min)
end
class << File
  prepend(Module.new do
    def open(path, *rest, &block)
      Process.kill('KILL', $$) if FAULT == 'killed after the proof' &&
        File.basename(path.to_s) == 'installed.json.new'
      full = ENV['FULL'].to_s.split(',')
      raise Errno::ENOSPC if full.include?(File.basename(path.to_s).delete_suffix('.new'))
      super
    end
  end)
end
Fiddle::Function.prepend(Module.new do
  def call(*args)
    return super if args.length != 3 || args[2] == 1
    if args[2] == 2
      $exchanges = $exchanges.to_i + 1
      return -1 if FAULT == 'no way back' && $exchanges == 2
      ending = FAULT[/killed (before|after) exchange #{$exchanges}/, 1]
      Process.kill('KILL', $$) if ending == 'before'
      super if ending
      Process.kill('KILL', $$) if ending
      return -1 if FAULT.start_with?('never')
      if FAULT == 'somebody else'
        File.rename(ARGV[0], ARGV[0] + '.first')
        FileUtils.cp_r(ARGV[0] + '.first', ARGV[0])
        return -1
      end
      return super
    end
    path = ARGV[0] + '/Contents/MacOS/Tuturuuu (Canary)'
    args[1][0, path.bytesize] = path
    path.bytesize
  end
end)
`;

/** Two small apps that really start. Each says so, and does what it is told. */
function twoApps(t: TestContext, does = 'exit 1') {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'private-recover-'));
  t.after(() => rmSync(top, { force: true, recursive: true }));
  const root = join(top, 'Updates');
  const folder = join(root, `stage-${'e'.repeat(40)}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const live = join(top, NAME);
  const staged = join(folder, NAME);
  const log = join(top, 'started');
  const receipt = join(folder, `healthy-${NONCE}`);
  for (const [path, name, then] of [
    [live, 'old', 'exit 0'],
    [staged, 'next', does.replaceAll('RECEIPT', `'${receipt}'`)],
  ] as const) {
    const program = join(path, 'Contents/MacOS');
    mkdirSync(program, { recursive: true });
    mkdirSync(join(path, 'Contents/_CodeSignature'));
    writeFileSync(join(path, 'Contents/_CodeSignature/CodeResources'), name);
    writeFileSync(join(path, 'marker'), name);
    const lines = [
      ...['#!/bin/sh', 'umask 077'],
      ...[`echo "${name}$${STAYED}" >> '${log}'`, then],
    ];
    writeFileSync(join(program, PRODUCT), `${lines.join('\n')}\n`);
    chmodSync(join(program, PRODUCT), 0o755);
  }
  const settings = JSON.stringify({ ...OFF, autoInstall: true });
  const switches = join(root, 'switches.json');
  writeFileSync(switches, settings, { mode: 0o600 });

  const env = (fault: string, full: string, left = '') => ({
    ...{ FAULT: fault, FULL: full, LEFT: left, KEY_TTL: '240' },
    ...{ PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
  });
  const run = (fault = '', full = '', left = '') =>
    spawnSync(
      '/usr/bin/ssh-agent',
      [
        ...withAgent(HELPER, 240).map((arg, index) =>
          index === 5 ? world + arg : arg
        ),
        ...[live, staged, String(GONE), NONCE, requirement(ID, OLD_HASH)],
        ...[requirement(ID, NEW_HASH), 'engine', SEALED],
        ...['101', settings, '99'],
        JSON.stringify({
          ...{ repository: 'example/owner', hostKey: 'test' },
          ...{ tip: 'a'.repeat(40), expires: Date.now() + 60_000 },
        }),
        ...READER,
      ],
      {
        env: env(fault, full, left),
        encoding: 'utf8',
        input: `${Buffer.from(
          [
            '-----BEGIN OPENSSH',
            'PRIVATE KEY-----\nU1lOVEhFVElD\n-----END OPENSSH',
            'PRIVATE KEY-----\n',
          ].join(' ')
        ).toString('base64')}\nY`,
        timeout: 20_000,
      }
    );
  /** The next start of the app, after which the helper above is no more. */
  const recover = (fault = '', full = '', input = 'Y', left = '') => {
    const swap = pendingSwap(root, live);
    assert.ok(swap);
    const args = recoverArgs(live, swap, GONE).map((arg, index) =>
      index === 2 ? world + arg : arg
    );
    return spawnSync('/usr/bin/ruby', args, {
      env: env(fault, full, left),
      encoding: 'utf8',
      input,
      timeout: 20_000,
    });
  };
  const marks = () =>
    [live, staged].map((path) => readFileSync(join(path, 'marker'), 'utf8'));
  const starts = async (...expected: string[]) => {
    const read = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
    const wanted = expected.map((one) => `${one}\n`).join('');
    for (let tries = 0; tries < 100 && read() !== wanted; tries += 1)
      await delay(50);
    assert.equal(read(), wanted);
  };
  /** The same, and nothing more opens after a moment either. */
  const stays = async (...expected: string[]) => {
    await starts(...expected);
    await delay(300);
    await starts(...expected);
  };
  const outcome = () => {
    const has = (name: string) => existsSync(join(folder, name));
    if (has('deferred.json')) return has('attempted') ? 'spent' : 'put off';
    if (!has('outcome.json')) return null;
    const text = readFileSync(join(folder, 'outcome.json'), 'utf8');
    return JSON.parse(text).outcome;
  };
  const pending = () => pendingSwap(root, live);
  return {
    ...{ folder, live, marks, outcome, pending, receipt, recover, root, run },
    ...{ staged, starts, stays, switches },
  };
}
const options = { skip: process.platform !== 'darwin' };

test(
  'a helper that is killed after the exchange: the next start brings the old app back',
  options,
  async (t) => {
    const { folder, marks, outcome, pending, recover, run, starts } =
      twoApps(t);
    assert.notEqual(run('killed after the exchange').status, 0);
    assert.deepEqual(marks(), ['next', 'old']);
    assert.equal(existsSync(join(folder, 'installed.json')), false);
    assert.equal(outcome(), null);
    assert.deepEqual([pending()?.before, pending()?.after], ['99', '101']);
    const { status, stderr } = recover();
    assert.equal(status, 0, stderr);
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('old');
    assert.equal(outcome(), 'rollback');
    assert.equal(pending(), null);
  }
);

test(
  'a helper that is killed while the new app runs leaves the same way back',
  options,
  async (t) => {
    const { marks, pending, recover, run, starts } = twoApps(t, 'exit 0');
    run('killed during the trial');
    assert.deepEqual(marks(), ['next', 'old']);
    await starts('next');
    // The way back works with a full disk too. Only its record is missing.
    recover('', 'outcome.json');
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('next', 'old');
    assert.equal(pending(), null);
  }
);

test(
  'a full disk when the new app is confirmed: the old app opens again',
  options,
  async (t) => {
    const says = 'printf "%s:101" $$ > RECEIPT; sleep 1; exit 0';
    const { folder, marks, outcome, pending, run, starts } = twoApps(t, says);
    run('', 'installed.json,outcome.json');
    assert.deepEqual(marks(), ['old', 'next']);
    assert.equal(existsSync(join(folder, 'installed.json')), false);
    await starts('next', 'old');
    assert.equal(outcome(), null);
    assert.equal(pending(), null);
  }
);

test(
  'a way back that fails is tried again at the next start, and an app always opens',
  options,
  async (t) => {
    const { marks, outcome, pending, recover, run, starts } = twoApps(t);
    run('no way back', 'outcome.json');
    assert.deepEqual(marks(), ['next', 'old']);
    await starts('next');
    recover('never');
    assert.deepEqual(marks(), ['next', 'old']);
    // It is told to stay, so it does not quit for the same thing again.
    await starts('next', 'next1');
    assert.ok(pending());
    recover();
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('next', 'next1', 'old');
    assert.equal(outcome(), 'rollback');
  }
);

for (const [step, place, opened] of [
  ['before exchange 1', ['old', 'next'], []],
  ['after exchange 1', ['next', 'old'], []],
  // The new app has ended with a fault by then.
  ['before exchange 2', ['next', 'old'], ['next']],
  ['after exchange 2', ['old', 'next'], ['next']],
] as const)
  test(
    `a helper that is killed right ${step} leaves one whole app, and the next start the old one`,
    options,
    async (t) => {
      const { marks, pending, recover, run, starts } = twoApps(t);
      run(`killed ${step}`);
      assert.deepEqual(marks(), place);
      await starts(...opened);
      const isBack = place[0] === 'old';
      assert.equal(pending() === null, isBack);
      if (isBack) return;
      // The way back can be interrupted as well.
      recover('killed before exchange 1');
      assert.deepEqual(marks(), ['next', 'old']);
      assert.ok(pending());
      recover('killed after exchange 1');
      assert.deepEqual(marks(), ['old', 'next']);
      assert.equal(pending(), null);
      await starts(...opened);
    }
  );

test('a full disk before the exchange changes nothing', options, async (t) => {
  const early = twoApps(t);
  const { status, stdout } = early.run('', 'room');
  assert.notEqual(status, 0);
  // The app never hears that it may close.
  assert.equal(stdout, '');
  assert.deepEqual(early.marks(), ['old', 'next']);
  assert.equal(existsSync(join(early.folder, 'attempted')), false);

  const late = twoApps(t);
  assert.equal(late.run('', 'attempted').stdout, 'ready\n');
  assert.deepEqual(late.marks(), ['old', 'next']);
  await late.starts('old');
  assert.equal(late.pending(), null);
});

test(
  'a confirmed app stays, and a start after that goes nowhere',
  options,
  async (t) => {
    const says = 'printf "%s:101" $$ > RECEIPT; sleep 1; exit 0';
    const { marks, outcome, pending, run, starts } = twoApps(t, says);
    const { status, stderr } = run();
    assert.equal(status, 0, stderr);
    assert.deepEqual(marks(), ['next', 'old']);
    assert.equal(outcome(), 'healthy');
    assert.equal(pending(), null);
    await starts('next');
  }
);

for (const kind of ['open to others', 'link', 'second name'] as const)
  test(
    `settings or a proof that is no private file (${kind}) counts for nothing`,
    options,
    async (t) => {
      const spoil = {
        'open to others': 'chmod 644 RECEIPT',
        link: 'mv RECEIPT RECEIPT.real; ln -s RECEIPT.real RECEIPT',
        'second name': 'ln RECEIPT RECEIPT.real',
      }[kind];
      // Written and spoiled under another name, so there is no good one between.
      const says = [
        'printf "%s:101" $$ > RECEIPT.new',
        spoil.replaceAll(/RECEIPT(?!\.)/g, 'RECEIPT.new'),
        'mv RECEIPT.new RECEIPT; sleep 1; exit 1',
      ].join('; ');
      const proof = twoApps(t, says);
      proof.run();
      assert.deepEqual(proof.marks(), ['old', 'next']);
      assert.equal(proof.outcome(), 'rollback');
      await proof.starts('next', 'old');

      const settings = twoApps(t);
      const { switches } = settings;
      if (kind === 'open to others') chmodSync(switches, 0o644);
      else if (kind === 'second name') linkSync(switches, `${switches}.real`);
      else {
        renameSync(switches, `${switches}.real`);
        symlinkSync(`${switches}.real`, switches);
      }
      settings.run();
      assert.deepEqual(settings.marks(), ['old', 'next']);
      assert.equal(settings.outcome(), 'put off');
      await settings.starts('old');
    }
  );

test('only the exact two apps of an exchange go back', options, (t) => {
  const { folder, live, pending, root, run, staged } = twoApps(t);
  run('killed after the exchange');
  assert.ok(pending());
  const attempted = join(folder, 'attempted');
  const text = readFileSync(attempted, 'utf8');
  const write = (value: string) =>
    writeFileSync(attempted, value, { mode: 0o600 });
  // A helper without a way back wrote only this.
  write('101');
  assert.equal(pending(), null);
  // Nobody can tell what these mean, and that is no "nothing to do".
  const own = JSON.parse(text);
  for (const wrong of [
    ...['', '{}', 'null', text.slice(0, -4)],
    JSON.stringify({ ...own, v: 2 }),
    JSON.stringify({ ...own, oldHash: '*' }),
    JSON.stringify({ ...own, newHash: null }),
    JSON.stringify({ ...own, sha256: 'a' }),
    JSON.stringify({ ...own, original: '1' }),
  ]) {
    write(wrong);
    assert.throws(pending, Error, wrong);
  }
  write(text);
  chmodSync(root, 0o755);
  assert.throws(pending);
  chmodSync(root, 0o700);
  assert.ok(pending());
  const swapped = (path: string, look: () => void) => {
    cpSync(path, `${path}.copy`, { recursive: true });
    renameSync(path, `${path}.first`);
    renameSync(`${path}.copy`, path);
    look();
    rmSync(path, { recursive: true });
    renameSync(`${path}.first`, path);
    assert.ok(pending());
  };
  // Somebody put another app in place, so this exchange is over.
  swapped(live, () => assert.equal(pending(), null));
  // The app of the exchange is there, but the last one is gone.
  swapped(staged, () => assert.throws(pending));
});

test('without a folder for updates there is nothing to bring back', (t) => {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'private-recover-'));
  t.after(() => rmSync(top, { force: true, recursive: true }));
  assert.equal(pendingSwap(join(top, 'Updates'), top), null);
});

test(
  'only a private record of this very build confirms it',
  options,
  async (t) => {
    const says = 'printf "%s:101" $$ > RECEIPT; sleep 1; exit 0';
    const { folder, marks, pending, recover, run, starts } = twoApps(t, says);
    // The app says that it works, and then the helper is gone.
    run('killed after the proof');
    assert.deepEqual(marks(), ['next', 'old']);
    await starts('next');
    const path = join(folder, 'installed.json');
    const right = { build: '101', sha256: SEALED };
    const text = JSON.stringify(right);
    const other = `${path}.other`;
    const write = (value: string, mode = 0o600) => {
      writeFileSync(path, value);
      chmodSync(path, mode);
    };
    const kinds: Record<string, () => void> = {
      nothing() {},
      folder: () => mkdirSync(path),
      'a link to nowhere': () => symlinkSync(other, path),
      'a link': () => {
        writeFileSync(other, text, { mode: 0o600 });
        symlinkSync(other, path);
      },
      'a second name': () => {
        writeFileSync(other, text, { mode: 0o600 });
        linkSync(other, path);
      },
      'open to others': () => write(text, 0o644),
      'another build': () => write(JSON.stringify({ ...right, build: '100' })),
      'another app': () => write(JSON.stringify({ ...right, sha256: 'a' })),
      'more than that': () => write(JSON.stringify({ ...right, also: 1 })),
      'half of it': () => write(text.slice(0, -3)),
    };
    const clear = () => {
      for (const each of [path, other])
        rmSync(each, { force: true, recursive: true });
    };
    for (const [kind, make] of Object.entries(kinds)) {
      make();
      assert.equal(isConfirmed(folder, right), false, kind);
      assert.ok(pending(), kind);
      clear();
    }
    write(text);
    assert.equal(isConfirmed(folder, right), true);
    assert.equal(pending(), null);
    clear();
    // The way back judges the same for itself.
    mkdirSync(path);
    assert.equal(recover().status, 0);
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('next', 'old');
  }
);

test('an app is confirmed only once the record is there', async (t) => {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'private-recover-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  const right = { build: '101', sha256: SEALED };
  let looks = 0;
  const isThere = await awaitConfirmed(folder, right, async () => {
    looks += 1;
    // The disk is full at first, and what is there then is another build.
    const build = looks < 3 ? '100' : '101';
    writeFileSync(
      join(folder, 'installed.json'),
      JSON.stringify({ ...right, build }),
      { mode: 0o600 }
    );
  });
  assert.deepEqual([isThere, looks], [true, 3]);
});

test(
  'the way back holds the lock before the app quits, and hears if it stays',
  options,
  async (t) => {
    const { folder, marks, pending, recover, run, starts, stays } = twoApps(t);
    run('killed after the exchange');
    const holds =
      'f = File.open(ARGV[0], File::RDWR); f.flock(File::LOCK_EX); puts 1; STDOUT.flush; STDIN.read';
    const other = spawn(
      '/usr/bin/ruby',
      ['--disable-gems', '-e', holds, join(folder, 'lock')],
      { stdio: ['pipe', 'pipe', 'inherit'] }
    );
    await once(other.stdout, 'data');
    // It never says that it is ready, so the app stays open.
    const refused = recover();
    assert.notEqual(refused.status, 0);
    assert.equal(refused.stdout, '');
    other.stdin.end();
    await once(other, 'exit');
    // The app did not quit after all.
    const cancelled = recover('', '', '');
    assert.equal(cancelled.stdout, 'ready\n');
    assert.deepEqual(marks(), ['next', 'old']);
    await stays();
    assert.ok(pending());
    assert.equal(recover().stdout, 'ready\n');
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('old');
  }
);

test(
  'the disk has another number after a restart of the Mac',
  options,
  async (t) => {
    const { folder, marks, pending, recover, run, starts } = twoApps(t);
    run('killed after the exchange');
    const attempted = join(folder, 'attempted');
    const own = JSON.parse(readFileSync(attempted, 'utf8'));
    const write = (change: (place: string) => string) =>
      writeFileSync(
        attempted,
        JSON.stringify({
          ...own,
          original: change(own.original),
          candidate: change(own.candidate),
        }),
        { mode: 0o600 }
      );
    // Another folder on the disk is still another app.
    write((place) => `${place}1`);
    assert.equal(pending(), null);
    write((place) => place.replace(/^\d+/, (disk) => `${Number(disk) + 1}`));
    const found = pending();
    assert.deepEqual(
      [found?.original, found?.candidate],
      [own.original, own.candidate]
    );
    assert.equal(recover().status, 0);
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('old');
  }
);

const ENGINE = 'Contents/Resources/lumen/lumen';
const MAIN = `Contents/MacOS/${PRODUCT}`;

test(
  'the app does not quit while something else keeps its files',
  options,
  async (t) => {
    const { live, marks, pending, recover, run, staged, starts, stays } =
      twoApps(t);
    run('killed after the exchange');
    const uid = process.getuid?.();
    for (const left of [
      `42 1 ${uid} ${live}/${ENGINE}`,
      `42 1 ${uid} ${staged}/${ENGINE}`,
      // Another person of this Mac has the app open.
      `42 1 9999 ${live}/${MAIN}`,
    ]) {
      const { status, stdout } = recover('', '', 'Y', left);
      assert.notEqual(status, 0, left);
      assert.equal(stdout, '', left);
    }
    assert.deepEqual(marks(), ['next', 'old']);
    await stays();
    assert.ok(pending());
    // It is gone, so the next start goes back. What belongs to the app that is
    // about to quit does not count.
    const own = `42 ${GONE} ${uid} ${live}/${ENGINE}`;
    assert.equal(recover('', '', '', own).stdout, 'ready\n');
    recover();
    assert.deepEqual(marks(), ['old', 'next']);
    await starts('old');
  }
);

for (const [who, file, opens] of [
  ['an engine', ENGINE, true],
  ['the app of another person', MAIN, true],
  ['the app itself', MAIN, false],
] as const)
  test(
    `${who} that comes after the app quit: no exchange, and the app is open`,
    options,
    async (t) => {
      const { live, marks, pending, recover, run, starts, stays } = twoApps(t);
      run('killed after the exchange');
      const uid =
        who === 'the app of another person' ? 9999 : process.getuid?.();
      const left = `42 1 ${uid} ${live}/${file}`;
      assert.equal(recover('comes later', '', 'Y', left).stdout, 'ready\n');
      assert.deepEqual(marks(), ['next', 'old']);
      assert.ok(pending());
      if (opens) await starts('next1');
      else await stays();
    }
  );

test(
  'an engine without its guardian holds an update back, and never the app',
  options,
  async (t) => {
    const early = twoApps(t);
    const left = `42 1 ${process.getuid?.()} ${early.live}/${ENGINE}`;
    // The app never hears that it may close.
    const { status, stdout } = early.run('', '', left);
    assert.notEqual(status, 0);
    assert.equal(stdout, '');
    assert.deepEqual(early.marks(), ['old', 'next']);
    assert.equal(existsSync(join(early.folder, 'attempted')), false);

    const late = twoApps(t);
    const own = `42 1 ${process.getuid?.()} ${late.live}/${ENGINE}`;
    assert.equal(late.run('comes later', '', own).stdout, 'ready\n');
    assert.deepEqual(late.marks(), ['old', 'next']);
    assert.equal(late.outcome(), 'put off');
    await late.starts('old');
  }
);

test(
  'a helper that ends before the exchange has tried nothing',
  options,
  async (t) => {
    const { folder, marks, outcome, pending, run, starts } = twoApps(t);
    run('killed before the exchange');
    assert.deepEqual(marks(), ['old', 'next']);
    assert.equal(pending(), null);
    assert.equal(existsSync(join(folder, 'attempted')), false);
    run();
    assert.equal(outcome(), 'rollback');
    await starts('next', 'old');
  }
);

for (const [fault, place] of [
  // The last app is back, and is no longer the one that was verified.
  ['refused: old', ['old', 'next']],
  // It could not come back, and the one that is there is not right either.
  ['never, refused: next', ['next', 'old']],
  ['somebody else', ['next', 'old']],
] as const)
  test(
    `an app that is not one of the two, or not verified in place, never opens (${fault})`,
    options,
    async (t) => {
      const { marks, outcome, recover, run, stays } = twoApps(t);
      run('killed after the exchange');
      const { status, stdout } = recover(fault);
      assert.equal(stdout, 'ready\n');
      assert.notEqual(status, 0);
      assert.deepEqual(marks(), place);
      assert.equal(outcome(), null);
      await stays();
    }
  );
