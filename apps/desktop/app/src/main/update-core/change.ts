import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { type Armed, armed, READY_LIMIT_MS } from './armed.ts';
import { requirementOf } from './assess.ts';
import { exchange, type Kind, recovery } from './exchange.ts';
import type { Swap } from './journal.ts';
import type { Offer, Rule } from './offer.ts';

// For a channel whose apps Apple has not seen, and whose data goes back together
// with the app. An older app may not understand what a newer one has written.
//
// Right before the exchange, the whole data folder is copied. On the disk of a
// Mac this is a clone, which takes no room until one of the two changes. If the
// new app doesn't come up well, both folders change places in one step, and then
// the apps do. Nothing is deleted or merged: what was written meanwhile stays in
// the slot of the update. Which folder is which is told by its number on the
// disk, so a way back that was cut off is finished, and never done twice.
const DATA = String.raw`
require 'fileutils'
copy = File.join(folder, 'data')
# The copy can't lie in what it is a copy of.
raise if (folder + '/').start_with?(data_folder + '/')
clone = Fiddle::Function.new(Fiddle::Handle::DEFAULT['clonefile'],
  [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
describe = Fiddle::Function.new(Fiddle::Handle::DEFAULT['copyfile'],
  [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
keep = lambda do
  fresh = copy + '.new'
  # Of a try that came to nothing. The data itself never left its place then.
  [fresh, copy].each { |one| FileUtils.rm_r(one) if File.symlink?(one) || File.exist?(one) }
  device = File.lstat(data_folder).dev
  # 7: rights, dates and marks, such as the one that keeps it out of backups.
  folder_like = lambda do |from, to|
    Dir.mkdir(to, 0700)
    raise unless describe.call(from, to, nil, 7) == 0
  end
  folder_like.call(data_folder, fresh)
  left = ['']
  until left.empty?
    at = left.pop
    Dir.children(File.join(data_folder, at)).each do |name|
      one = at.empty? ? name : File.join(at, name)
      from, to = File.join(data_folder, one), File.join(fresh, one)
      s = File.lstat(from)
      raise unless s.owned? && s.dev == device
      if s.directory?
        folder_like.call(from, to)
        left.push(one)
      elsif s.symlink?
        File.symlink(File.readlink(from), to)
      elsif s.file?
        # 1 is CLONE_NOFOLLOW.
        raise unless clone.call(from, to, 1) == 0
      end
      # A socket or a pipe belonged to a program that has ended.
    end
  end
  File.rename(fresh, copy)
  File.open(folder) { |place| solid.call(place) }
  identity.call(copy)
end
restore = lambda do
  exchange.call(data_folder, copy, 2) if identity.call(data_folder) == data && identity.call(copy) == kept
  # An older app never opens with the data of a newer one.
  raise unless identity.call(data_folder) == kept
end
# If the apps can't change places after the data did, the data goes back again.
swap_apps = swap
swap = lambda do
  swap_apps.call
rescue StandardError
  exchange.call(data_folder, copy, 2) if kept && identity.call(data_folder) == kept && identity.call(copy) == data
  raise
end
`.trimStart();

/** `program` is the name of the app, without the ending. */
export const withData = (program: string): Kind => ({
  program,
  verify: String.raw`verify = lambda do |path, rule, _|
  raise unless system('/usr/bin/codesign', '--verify', '--deep', '--strict', '-R', rule, path)
end
`,
  given:
    String.raw`nonce, old_rule, new_rule, engine_rule, checksum, build, expires, before, issued, seen, data_folder = ARGV.drop(3)
auth = { 'expires' => Integer(expires) }
raise unless issued =~ /\A[1-9]\d{0,15}\z/
data = identity.call(data_folder)
kept = nil
` + DATA,
  offered: String.raw`  # An offer that this Mac has seen since then replaces this one.
  raise unless read_private.call(seen) == issued
`,
  unchanged: String.raw`  raise unless read_private.call(seen) == issued
`,
  keep: String.raw`  raise unless identity.call(data_folder) == data && data.split(':')[0] == original.split(':')[0]
  kept = Timeout.timeout(120) { keep.call }
  raise unless free.call
`,
  record: ', **(kept ? { data: data, kept: kept } : {})',
  restore: '      restore.call\n',
  givenLeft:
    String.raw`old_rule, new_rule, engine_rule, checksum, original, candidate, before, build, data_folder, data, kept = ARGV.drop(3)
` + DATA,
  restoreLeft: '  restore.call\n',
});

const start = (script: string, args: string[]): Promise<Armed> =>
  armed(
    // macOS's own Ruby, with a script from this signed app. Nothing of an offer
    // becomes part of it: every value comes in as an argument.
    spawn('/usr/bin/ruby', ['--disable-gems', '-e', script, '--', ...args], {
      cwd: '/',
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        LC_ALL: 'en_US.UTF-8',
        PATH: '/usr/bin:/bin',
      },
    }),
    READY_LIMIT_MS
  );

/** Where this app and its data lie. */
export type Place = {
  /** The app that runs, and the name of its folder. */
  live: string;
  name: string;
  program: string;
  /** The folder with all data of the app. */
  data: string;
};

export type Change = {
  place: Place;
  /** The folder of the new build, as `lastLook` gave it. */
  slot: string;
  rule: Rule;
  offer: Offer;
  /** The file with the time of the newest offer that this Mac has seen. */
  seen: string;
  /** The code hash and the build of the app that runs. */
  oldHash: string;
  before: string;
};

export const changeArgs = (
  { place, slot, rule, offer, seen, oldHash, before }: Change,
  nonce: string,
  pid: number
): string[] => [
  ...[place.live, join(slot, place.name), String(pid), nonce],
  ...[requirementOf(rule, oldHash), requirementOf(rule, offer.cdHash), ''],
  ...[offer.seal, offer.build, String(offer.expires), before],
  ...[String(offer.issued), seen, place.data],
];

/** It is ready once both apps are verified, and acts only after the quit. */
export const prepareChange = (change: Change): Promise<Armed> =>
  start(
    exchange(withData(change.place.program)),
    changeArgs(change, randomBytes(24).toString('hex'), process.pid)
  );

export const returnArgs = (
  place: Place,
  rule: Rule,
  swap: Swap,
  pid: number
): string[] => [
  ...[place.live, join(swap.folder, place.name), String(pid)],
  ...[requirementOf(rule, swap.oldHash), requirementOf(rule, swap.newHash)],
  ...['', swap.sha256, swap.original, swap.candidate, swap.before, swap.after],
  // Without a copy on record, nothing counts as the right data, so it stays.
  ...[place.data, swap.data ?? '', swap.kept ?? ''],
];

/** Rejects if the way back is not ready, and then the app has to stay. */
export const prepareReturn = (
  place: Place,
  rule: Rule,
  swap: Swap
): Promise<Armed> =>
  start(
    recovery(withData(place.program)),
    returnArgs(place, rule, swap, process.pid)
  );
