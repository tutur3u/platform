import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { armed, READY_LIMIT_MS } from './armed.ts';
import {
  READER,
  withAgent,
  writeIdentity,
  type Authorisation,
} from './github.ts';
import { ID, NAME, type Pin, requirement } from './policy.ts';

// macOS system Ruby supplies the FFI for renamex_np(RENAME_SWAP). No shell, PATH
// lookup, downloaded scripts or elevated privileges.
//
// What the exchange guarantees: it is one step of the file system, so after a
// power loss each place holds one whole app, the old or the new one. The helper
// compares both folders by device and number right before and right after it, and
// checks the signature again in the final place, before anything starts there.
// A program of the same person can change these folders at any time, with or
// without an update. No check here can rule that out after the last one.
//
// macOS puts its download mark on everything that this app writes. It would then
// question or move the new app, so the helper takes the mark off the one copy that
// it has just verified. No other part of the app takes a mark away, and a build
// that somebody downloads by hand keeps its own.
const COMMON = String.raw`
require 'fiddle'
require 'digest/sha2'
require 'timeout'
require 'json'
require 'open3'
File.umask(0077)
live, next_app, parent = ARGV
folder = File.dirname(next_app)
exchange = Fiddle::Function.new(Fiddle::Handle::DEFAULT['renamex_np'],
  [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
swap = lambda { raise unless exchange.call(live, next_app, 2) == 0 }
identity = lambda do |path|
  s = File.lstat(path)
  raise unless s.directory? && s.owned? && File.realpath(path) == path
  s.dev.to_s + ':' + s.ino.to_s
end
private_file = lambda do |file|
  s = file.stat
  raise unless s.file? && s.owned? && s.nlink == 1 && (s.mode & 0077) == 0 && s.size <= 2048
  file
end
# The same open file is checked and read, so nothing can take its place between.
read_private = lambda do |path|
  File.open(path, File::RDONLY | File::NOFOLLOW | File::NONBLOCK) do |file|
    private_file.call(file).read(2049)
  end
end
# On macOS, fsync alone leaves it in the cache of the disk. 51 is F_FULLFSYNC.
solid = lambda do |file|
  file.fsync
  begin
    file.fcntl(51)
  rescue SystemCallError
    # This disk has no such call.
  end
end
# On the disk as a whole, or not there. An earlier one is never replaced.
record = lambda do |name, value|
  path = File.join(folder, name)
  fresh = path + '.new'
  raise if File.symlink?(path) || File.exist?(path)
  File.unlink(fresh) if File.symlink?(fresh) || File.exist?(fresh)
  File.open(fresh, File::WRONLY | File::CREAT | File::EXCL | File::NOFOLLOW, 0600) do |file|
    file.write(value)
    solid.call(file)
  end
  File.rename(fresh, path)
  File.open(folder) { |place| solid.call(place) }
end
# One helper at a time works on a slot. The system lets go when that one ends,
# however it ends.
lock = private_file.call(File.open(File.join(folder, 'lock'),
  File::RDWR | File::CREAT | File::NOFOLLOW, 0600))
verify = lambda do |path, rule, engine_rule|
  raise unless system('/usr/bin/codesign', '--verify', '--deep', '--strict', '-R', rule, path)
  raise unless system('/usr/bin/codesign', '--verify', '--strict', '-R', engine_rule, File.join(path, 'Contents/Resources/lumen/lumen'))
  _, assessment, status = Open3.capture3('/usr/sbin/spctl', '--assess', '--type', 'execute', '--verbose=4', path)
  raise unless status.success? && assessment.lines.map(&:chomp).include?('source=Notarized Developer ID')
end
sealed = lambda do |path, checksum|
  raise unless Digest::SHA256.file(File.join(path, 'Contents/_CodeSignature/CodeResources')).hexdigest == checksum
end
# Something of that name is no confirmation. It has to name this very build.
confirmed = lambda do |build, checksum|
  JSON.parse(read_private.call(File.join(folder, 'installed.json'))) == { 'build' => build, 'sha256' => checksum }
rescue StandardError
  false
end
# Only the final, guarded Electron quit arms this process. EOF cancels.
armed = lambda do
  STDOUT.puts 'ready'
  STDOUT.flush
  STDOUT.reopen(File::NULL, 'w')
  exit unless IO.select([STDIN], nil, nil, 90) && STDIN.read(1) == 'Y'
end
exe = File.join(live, 'Contents/MacOS/Tuturuuu (Canary)')
launch = lambda do |env|
  ENV.delete('SSH_AUTH_SOCK')
  ENV.delete('SSH_AGENT_PID')
  ENV.delete('KEY_TTL')
  Process.spawn(env, [exe, exe], in: File::NULL, out: File::NULL, err: File::NULL)
end
closed = lambda do
  listing, _, status = Open3.capture3('/bin/ps', '-axww', '-o', 'comm=')
  status.success? && !listing.strip.empty? &&
    listing.lines.none? { |line| line.lstrip.start_with?(live + '/', next_app + '/') }
rescue SystemCallError
  false
end
# What runs from the two folders, as its number, its parent, its person and its file.
inside = lambda do
  listing, _, status = Open3.capture3('/bin/ps', '-axww', '-o', 'pid=,ppid=,uid=,comm=')
  every = listing.lines.map { |line| line.strip.split(' ', 4) }
  raise unless status.success? && !every.empty? && every.all? { |one| one.length >= 3 }
  [every, every.select { |one| one[3].to_s.start_with?(live + '/', next_app + '/') }]
end
# Something that outlives the app, such as an engine without its guardian, keeps
# the files. Then the app must not quit for this. The next start of the engine in
# the app ends the one that was left.
alone = lambda do
  every, here = inside.call
  family = [parent]
  loop do
    more = every.select { |one| family.include?(one[1]) && !family.include?(one[0]) }
    break if more.empty?
    family.concat(more.map(&:first))
  end
  raise unless here.all? { |one| family.include?(one[0]) }
end
# Whatever else still runs there, the person gets the app. Only this person's own
# running app counts, and the app itself lets no second copy use one profile.
opened = lambda do
  inside.call.last.any? { |one| one[3] == exe && one[2] == Process.uid.to_s }
rescue StandardError
  false
end
# An app that somebody opens meanwhile finds 'working' and the lock, and quits at
# once by itself. So whoever starts an app here takes 'working' away first.
working = File.join(folder, 'working')
over = lambda { File.unlink(working) if File.symlink?(working) || File.exist?(working) }
free = lambda do
  40.times.any? do
    is = closed.call
    sleep 0.25 unless is
    is
  end
end
# One that is about to quit for this helper is no open app.
settled = lambda do
  40.times.any? do
    is = opened.call
    sleep 0.25 if is
    !is
  end
end
ended = lambda do
  60.times.any? do
    begin
      Process.kill(0, Integer(parent))
      sleep 0.5
      false
    rescue Errno::ESRCH
      true
    end
  end
end
`;

export const HELPER =
  COMMON +
  String.raw`
nonce, old_rule, new_rule, engine_rule, checksum, build, switches, before, approval, *agent = ARGV.drop(3)
auth = JSON.parse(approval)
raise unless auth.fetch('tip') =~ /\A[a-f0-9]{40}\z/ && auth.fetch('expires').is_a?(Integer)
receipt = File.join(folder, 'healthy-' + nonce)
attempt = File.join(folder, 'attempted')
raise unless lock.flock(File::LOCK_EX | File::LOCK_NB) == 0
original = identity.call(live)
candidate = identity.call(next_app)
raise unless original.split(':')[0] == candidate.split(':')[0] && original != candidate
raise unless File.writable?(File.dirname(live)) && !File.exist?(attempt)
# With a full disk the app does not even close.
room = File.join(folder, 'room')
File.unlink(room) if File.symlink?(room) || File.exist?(room)
begin
  File.open(room, File::WRONLY | File::CREAT | File::EXCL | File::NOFOLLOW, 0600) do |file|
    file.write("\0" * 1048576)
    file.fsync
  end
ensure
  File.unlink(room) if File.exist?(room)
end
MARK = 'com.apple.quarantine'
unmarked = lambda do |path|
  found, _, status = Open3.capture3('/usr/bin/find', path, '-xattrname', MARK, '-print', '-quit')
  raise unless status.success? && found.empty?
end
remove = Fiddle::Function.new(Fiddle::Handle::DEFAULT['removexattr'],
  [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
# Only this mark, only in this folder, and never through a link or a second name
# of a file. The first thing that is not as expected ends it.
unmark = lambda do |path|
  device = File.lstat(path).dev
  left = [path]
  until left.empty?
    one = left.pop
    s = File.lstat(one)
    raise unless s.owned? && s.dev == device
    raise unless s.directory? || s.symlink? || (s.file? && s.nlink == 1)
    # 1 is XATTR_NOFOLLOW, and 93 is ENOATTR: it had no mark.
    raise unless remove.call(one, MARK, 1) == 0 || Fiddle.last_error == 93
    left.concat(Dir.children(one).map { |name| File.join(one, name) }) if s.directory?
  end
end
current = lambda { raise unless auth['expires'] > (Time.now.to_f * 1000).to_i }
genuine = lambda do
  Timeout.timeout(60) do
    verify.call(next_app, new_rule, engine_rule)
    sealed.call(next_app, checksum)
  end
end
alone.call
over.call
# This reads every file of both apps, so it happens while the app still runs.
Timeout.timeout(60) { verify.call(live, old_rule, engine_rule) }
genuine.call
armed.call
exit unless ended.call
locate = Fiddle::Function.new(Fiddle::Handle::DEFAULT['proc_pidpath'],
  [Fiddle::TYPE_INT, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
# The file that really runs, which macOS may have moved to a place of its own.
in_place = lambda do |id|
  buffer = "\0" * 4096
  size = locate.call(id, buffer, buffer.bytesize)
  size > 0 && buffer.byteslice(0, size) == exe
end
said = lambda do |id|
  read_private.call(receipt) == id.to_s + ':' + build
rescue SystemCallError, RuntimeError
  false
end
# The next start finds the exchange by this, also if this helper is gone. Whatever
# ends before it was no try, so that build may be tried again.
tried = lambda do
  record.call('attempted', JSON.generate({ v: 1, before: before, after: build,
    oldHash: old_rule[/cdhash H"([a-f0-9]{40})"/, 1],
    newHash: new_rule[/cdhash H"([a-f0-9]{40})"/, 1], sha256: checksum, original: original, candidate: candidate }))
end
swapped = healthy = left = spent = false
pid = nil
begin
  record.call('working', '1')
  current.call
  # A withdrawal, replacement or unreachable repository leaves the old app intact,
  # and the new one with its mark.
  Timeout.timeout(30) do
    tip, _, status = Open3.capture3(*agent, auth.fetch('repository'),
      auth.fetch('hostKey'), 'tip', '', auth['tip'])
    raise unless status.success? && tip == auth['tip'] + "\n"
  end
  raise unless identity.call(next_app) == candidate
  # The person may have opened Canary again meanwhile. It makes way by itself.
  raise unless free.call
  # The last step before the exchange, and the checks start again after it. A
  # copy that is not as it should be now is never tried again.
  begin
    Timeout.timeout(30) { unmark.call(next_app) }
    raise unless identity.call(next_app) == candidate
    Timeout.timeout(30) { unmarked.call(next_app) }
    genuine.call
  rescue Timeout::Error
    raise
  rescue StandardError
    spent = true
    raise
  end
  raise unless free.call
  current.call
  raise unless JSON.parse(read_private.call(File.join(File.dirname(folder), 'switches.json'))) == JSON.parse(switches)
  raise unless identity.call(live) == original && identity.call(next_app) == candidate
  tried.call
  raise unless closed.call
  swap.call
  swapped = true
  raise unless identity.call(live) == candidate && identity.call(next_app) == original
  Timeout.timeout(120) do
    verify.call(live, new_rule, engine_rule)
    sealed.call(live, checksum)
    unmarked.call(live)
  end
  raise unless free.call
  over.call
  pid = launch.call('TUTURUUU_UPDATE_TRIAL' => File.basename(folder) + ':' + nonce + ':' + build)
  polls = 0
  # A trial that hangs, or waits behind the app's lock, may still hold work. So
  # this has no time limit: it ends with the proof, or with the trial itself.
  while pid
    polls += 1
    sleep(polls > 180 ? 5 : 0.5)
    if Process.waitpid(pid, Process::WNOHANG)
      pid = nil
      # After the first moments, a clean end is somebody's own quit.
      left = polls > 180 && $?&.success? == true
    elsif in_place.call(pid) && said.call(pid)
      begin
        # Only what is on the disk counts, so a next start knows it too.
        record.call('installed.json', JSON.generate({ build: build, sha256: checksum })) unless confirmed.call(build, checksum)
        healthy = true
        break
      rescue SystemCallError
        # A full disk. The app goes on, and there may be room before it ends.
      end
    end
  end
ensure
  result = healthy ? 'healthy' : (swapped ? 'rollback' : (spent ? 'refused' : 'deferred'))
  # Nothing was exchanged, and nothing is wrong with the copy. It stays for the
  # next time, which waits longer after each try.
  if result == 'deferred'
    File.unlink(attempt) if File.exist?(attempt)
    count = begin
      Integer(JSON.parse(read_private.call(File.join(folder, 'deferred.json')))['count'])
    rescue StandardError
      0
    end
    begin
      File.unlink(File.join(folder, 'deferred.json')) if count > 0
      record.call('deferred.json', JSON.generate({ count: count + 1, at: (Time.now.to_f * 1000).to_i }))
    rescue StandardError
      # The app opens all the same.
    end
  end
  # A copy that is not as it should be is no better the next time.
  begin
    tried.call if result == 'refused' && !File.exist?(attempt)
  rescue StandardError
    # The app opens all the same.
  end
  unless healthy
    if swapped
      # Never exchange the files under a running app, also after an error above.
      while pid
        sleep 5
        next unless Process.waitpid(pid, Process::WNOHANG)
        pid = nil
        left = $?&.success? == true
      end
      # Somebody may have opened it again since.
      sleep 5 until closed.call
      raise unless identity.call(live) == candidate && identity.call(next_app) == original
      swap.call
    end
    # Never launch two copies against one profile, and nothing after a quit.
    if !left && identity.call(live) == original
      Timeout.timeout(120) { verify.call(live, old_rule, engine_rule) }
      over.call
      launch.call({}) if settled.call && identity.call(live) == original
    end
  end
  over.call
  record.call('outcome.json', JSON.generate({ before: before, after: build, outcome: result })) unless result == 'deferred'
end
`;

/** The app that this one starts could not be exchanged for the last one. */
export const STAYED = 'TUTURUUU_UPDATE_STAYED';

/**
 * The way back when the helper above is gone. The app that found the exchange
 * starts this, and quits only once it is ready: it holds the lock of the slot,
 * and the last app is verified. Whichever of the two apps is in place at the end
 * is verified there before it opens. One that can't be verified never opens.
 */
export const RECOVER =
  COMMON +
  String.raw`
old_rule, new_rule, engine_rule, checksum, original, candidate, before, build = ARGV.drop(3)
# Another helper that still lives does the same itself.
raise unless lock.flock(File::LOCK_EX | File::LOCK_NB) == 0
over.call
pending = lambda do
  identity.call(live) == candidate && identity.call(next_app) == original && !confirmed.call(build, checksum)
end
raise unless pending.call
alone.call
Timeout.timeout(120) { verify.call(next_app, old_rule, engine_rule) }
armed.call
exit unless ended.call
begin
  raise unless 60.times.any? do
    free = closed.call
    sleep 0.5 unless free
    free
  end
  raise unless pending.call && closed.call
  swap.call
rescue StandardError
  # What is in place now decides below.
end
place = identity.call(live)
raise unless [original, candidate].include?(place)
back = place == original
Timeout.timeout(120) do
  verify.call(live, back ? old_rule : new_rule, engine_rule)
  sealed.call(live, checksum) unless back
end
raise unless identity.call(live) == place
launch.call(back ? {} : { '${STAYED}' => '1' }) unless opened.call
if back && !File.exist?(File.join(folder, 'outcome.json'))
  record.call('outcome.json', JSON.generate({ before: before, after: build, outcome: 'rollback' }))
end
`;

/**
 * Deletes the new app of an exchange that ended with the last app in place. The
 * mark may be off it, and its slot is never used again. The records stay.
 */
export const DISCARD =
  COMMON +
  String.raw`
require 'fileutils'
original, candidate, build, checksum = ARGV.drop(3)
# A helper that still lives needs both apps.
raise unless lock.flock(File::LOCK_EX | File::LOCK_NB) == 0
raise unless identity.call(live) == original && identity.call(next_app) == candidate
raise if original == candidate || confirmed.call(build, checksum)
raise if inside.call.last.any? { |one| one[3].start_with?(next_app + '/') }
FileUtils.rm_r(next_app)
`;

export async function prepare(
  live: string,
  folder: string,
  expected: Pin,
  oldHash: string,
  settings: string,
  authority: Authorisation,
  before: string
) {
  const nonce = randomBytes(24).toString('hex');
  const child = spawn(
    '/usr/bin/ssh-agent',
    [
      ...withAgent(HELPER, 240),
      live,
      join(folder, NAME),
      String(process.pid),
      nonce,
      requirement(ID, oldHash),
      requirement(ID, expected.cdHash),
      requirement(ID + '.engine'),
      expected.sha256,
      expected.build,
      settings,
      before,
      JSON.stringify(authority),
      ...READER,
    ],
    {
      cwd: '/',
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        KEY_TTL: '240',
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        LC_ALL: 'en_US.UTF-8',
        PATH: '/usr/bin:/bin',
      },
    }
  );
  return armed(child, READY_LIMIT_MS, () =>
    writeIdentity(child.stdin, 'github-read')
  );
}

export function receipt(folder: string, nonce: string, build: string) {
  writeFileSync(join(folder, 'healthy-' + nonce), process.pid + ':' + build, {
    mode: 0o600,
    flag: 'wx',
  });
}
