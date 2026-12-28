import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  READER,
  withAgent,
  writeIdentity,
  type Authorisation,
} from './github.ts';
import { ID, NAME, type Pin, requirement } from './policy.ts';

// macOS system Ruby supplies the FFI for renamex_np(RENAME_SWAP). Both
// directories stay intact even if power fails during the exchange. No shell,
// PATH lookup, downloaded scripts, elevated privileges or quarantine changes.
export const HELPER = String.raw`
require 'fiddle'
require 'digest/sha2'
require 'timeout'
require 'json'
require 'open3'
File.umask(0077)
live, next_app, parent, nonce, old_rule, new_rule, engine_rule, checksum, build, switches, before, approval, *agent = ARGV
auth = JSON.parse(approval)
raise unless auth.fetch('tip') =~ /\A[a-f0-9]{40}\z/ && auth.fetch('expires').is_a?(Integer)
folder = File.dirname(next_app)
receipt = File.join(folder, 'healthy-' + nonce)
attempt = File.join(folder, 'attempted')
exchange = Fiddle::Function.new(Fiddle::Handle::DEFAULT['renamex_np'],
  [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
swap = lambda { raise unless exchange.call(live, next_app, 2) == 0 }
identity = lambda do |path|
  s = File.lstat(path)
  raise unless s.directory? && s.owned? && File.realpath(path) == path
  [s.dev, s.ino]
end
original = identity.call(live)
candidate = identity.call(next_app)
raise unless original[0] == candidate[0] && original != candidate
raise unless File.writable?(File.dirname(live)) && !File.exist?(attempt)
verify = lambda do |path, rule|
  raise unless system('/usr/bin/codesign', '--verify', '--deep', '--strict', '-R', rule, path)
  raise unless system('/usr/bin/codesign', '--verify', '--strict', '-R', engine_rule, File.join(path, 'Contents/Resources/lumen/lumen'))
  _, assessment, status = Open3.capture3('/usr/sbin/spctl', '--assess', '--type', 'execute', '--verbose=4', path)
  raise unless status.success? && assessment.lines.map(&:chomp).include?('source=Notarized Developer ID')
end
# Only the final, guarded Electron quit arms this process. EOF cancels.
STDOUT.puts 'ready'
STDOUT.flush
STDOUT.reopen(File::NULL, 'w')
exit unless IO.select([STDIN], nil, nil, 90) && STDIN.read(1) == 'Y'
60.times do
  begin
    Process.kill(0, Integer(parent))
  rescue Errno::ESRCH
    parent = nil
    break
  end
  sleep 0.5
end
exit if parent
launch = lambda do |env|
  exe = File.join(live, 'Contents/MacOS/Tuturuuu (Canary)')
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
swapped = healthy = false
pid = nil
begin
  File.open(attempt, 'wx') { |f| f.write(build) }
  Timeout.timeout(120) do
    verify.call(live, old_rule)
    verify.call(next_app, new_rule)
    raise unless Digest::SHA256.file(File.join(next_app, 'Contents/_CodeSignature/CodeResources')).hexdigest == checksum
    raise unless auth['expires'] > (Time.now.to_f * 1000).to_i
    # A withdrawal, replacement or unreachable repository leaves the old app intact.
    tip, _, status = Open3.capture3(*agent, auth.fetch('repository'),
      auth.fetch('hostKey'), 'tip', '', auth['tip'])
    raise unless status.success? && tip == auth['tip'] + "\n"
    config = File.join(File.dirname(folder), 'switches.json')
    record = File.lstat(config)
    raise unless record.file? && record.owned? && record.nlink == 1 && (record.mode & 0077) == 0
    raise unless JSON.parse(File.read(config, 2049)) == JSON.parse(switches)
  end
  # The person may have opened Canary again while we verified the offer.
  raise unless closed.call
  raise unless identity.call(live) == original && identity.call(next_app) == candidate
  raise unless auth['expires'] > (Time.now.to_f * 1000).to_i
  swap.call
  swapped = true
  pid = launch.call('TUTURUUU_UPDATE_TRIAL' => File.basename(folder) + ':' + nonce + ':' + build)
  180.times do
    sleep 0.5
    if Process.waitpid(pid, Process::WNOHANG)
      pid = nil
      break
    end
    if File.file?(receipt) && !File.symlink?(receipt) && File.read(receipt, 128) == pid.to_s + ':' + build
      healthy = true
      File.open(File.join(folder, 'installed.json'), 'wx') do |file|
        file.write(JSON.generate({ build: build, sha256: checksum }))
        file.fsync
      end
      break
    end
  end
ensure
  result = healthy ? 'healthy' : (swapped ? 'rollback' : 'deferred')
  unless healthy
    if swapped
      raise unless identity.call(live) == candidate && identity.call(next_app) == original
      swap.call
    end
    # A stalled app may still own documents. Never kill it or launch two
    # copies against one profile. Its next normal launch uses the old bundle.
    if !pid && identity.call(live) == original
      Timeout.timeout(120) { verify.call(live, old_rule) }
      launch.call({}) if closed.call
    end
  end
  File.open(File.join(folder, 'outcome.json'), 'wx') do |file|
    file.write(JSON.generate({ before: before, after: build, outcome: result }))
    file.fsync
  end
end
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
  let alive = true;
  child.stdin.on('error', () => {
    alive = false;
  });
  await new Promise<void>((resolve, reject) => {
    const fail = () => {
      alive = false;
      clearTimeout(timer);
      child.stdin.destroy();
      reject(new Error('Helper unavailable'));
    };
    const timer = setTimeout(fail, 10_000);
    child.on('error', fail);
    child.on('exit', fail);
    child.stdout.on('error', fail);
    try {
      writeIdentity(child.stdin, 'github-read');
    } catch {
      fail();
      return;
    }
    child.stdout.once('data', (line: Buffer) => {
      if (line.toString() !== 'ready\n') return fail();
      clearTimeout(timer);
      resolve();
    });
  });
  child.unref();
  return {
    ready: () => alive && child.stdin.writable,
    cancel: () => child.stdin.destroy(),
    // Electron's quit event is synchronous. A blocked or lost pipe fails closed.
    commit() {
      if (alive) child.stdin.end('Y');
    },
  };
}

export function receipt(folder: string, nonce: string, build: string) {
  writeFileSync(join(folder, 'healthy-' + nonce), process.pid + ':' + build, {
    mode: 0o600,
    flag: 'wx',
  });
}
