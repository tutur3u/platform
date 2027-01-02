import { execFile } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { begins, mayBegin } from '../offline/under-way.ts';
import {
  type Approval,
  approved,
  CheckFault,
  OfferExpired,
  requireUpdate,
} from './approval.ts';
import { decryptDevice, deviceRead } from './device.ts';
import { ownerMaterial, signedAgeDigest } from './material.ts';
import { ID, requirement } from './policy.ts';
import { directory } from './stage.ts';

export type OwnerFeed = {
  repository: string;
  hostKey: string;
  approvalPem: string;
  ageSha256: string;
};

// This is a build input in the signed owner app. Never read trust anchors
// from the profile, update repository, command line or process environment.
export function ownerFeed(): OwnerFeed | null {
  try {
    return ownerMaterial(process.resourcesPath);
  } catch {
    return null;
  }
}

export type Authorisation = {
  tip: string;
  expires: number;
  repository: string;
  hostKey: string;
};

export type Offer = {
  record: Approval;
  authority: Authorisation;
};

// The same bounded read-only transport runs before downloading and inside
// the final swap helper. The agent belongs to this one command. It exits
// with the command and drops the key on its own deadline even on a hang.
export const ACCESS = String.raw`
require 'base64'
require 'open3'
require 'tmpdir'
require 'timeout'
File.umask(0077)
repo, host, mode, dest, tip, hash, size = ARGV
raise unless repo =~ /\A[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\z/
raise unless host =~ /\Assh-ed25519 [a-zA-Z0-9+\/=]{60,100}\z/
url = 'git@github.com:' + repo + '.git'
ref = 'refs/heads/main'
ENV['GIT_CONFIG_NOSYSTEM'] = '1'
ENV['GIT_CONFIG_GLOBAL'] = '/dev/null'
ENV['GIT_ALLOW_PROTOCOL'] = 'ssh'
ENV['GIT_TERMINAL_PROMPT'] = '0'
ENV['SSH_ASKPASS_REQUIRE'] = 'never'
Process.setrlimit(:FSIZE, 72 * 1024 * 1024)
Timeout.timeout(mode == 'chunks' ? 480 : 35) do
  Dir.mktmpdir('canary-', '/private/tmp') do |private_dir|
    raise unless private_dir =~ /\A\/private\/tmp\/canary-[a-zA-Z0-9_-]+\z/
    ENV['HOME'] = private_dir
    hosts = File.join(private_dir, 'known_hosts')
    File.write(hosts, "github.com " + host + "\n")
    ENV['GIT_SSH_COMMAND'] = [
      '/usr/bin/ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=10',
      '-o ServerAliveInterval=10 -o ServerAliveCountMax=2 -o IdentityFile=none',
      '-o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null',
      '-o HostKeyAlgorithms=ssh-ed25519 -o UserKnownHostsFile=' + hosts
    ].join(' ')
    git = ['/usr/bin/git', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.version=2']
    head, problem, status = Open3.capture3(*git, 'ls-remote', '--exit-code', '--refs', url, ref)
    # GitHub answered, and it does not let this Mac in. The text goes no further.
    exit 77 if !status.success? && problem =~ /Permission denied \(publickey\)|ERROR: Repository not found/
    raise unless status.success? && head =~ /\A[0-9a-f]{40}\trefs\/heads\/main\n\z/
    current = head[0, 40]
    raise if tip && tip != current
    unless mode == 'tip'
      bare = File.join(private_dir, 'repo')
      raise unless system(*git, 'clone', '--bare', '--no-tags', '--depth=1',
        '--single-branch', '--branch=main', '--filter=blob:none', '--quiet', url, bare,
        out: File::NULL)
      git += ['--git-dir=' + bare]
      cloned, _, status = Open3.capture3(*git, 'rev-parse', ref)
      raise unless status.success? && cloned.chomp == current
      blob = lambda do |path, file, maximum|
        spec = current + ':' + path
        n, _, ok = Open3.capture3(*git, 'cat-file', '-s', spec)
        raise unless ok.success? && Integer(n).between?(1, maximum)
        File.open(File.join(dest, file), 'wx') do |out|
          raise unless system(*git, 'cat-file', 'blob', spec, out: out)
        end
      end
      if mode == 'offer'
        blob.call('offer.json', 'offer.json', 4096)
        blob.call('offer.sig', 'offer.sig', 64)
      else
        raise unless mode == 'chunks' && hash =~ /\A[0-9a-f]{64}\z/
        total = Integer(size)
        raise unless total.between?(1, 512 * 1024 * 1024)
        chunk = 64 * 1024 * 1024
        # Only for the progress: the app reads the sizes of the files in there.
        File.write(File.join(dest, 'place'), private_dir)
        ((total + chunk - 1) / chunk).times do |i|
          blob.call(hash + '/' + i.to_s, i.to_s, [chunk, total - i * chunk].min)
        end
      end
    end
    STDOUT.puts current
  end
end
`;

// Only the signed app opens the Keychain. Its child receives one identity
// through a private pipe before accepting a separate quit acknowledgement.
export const LOAD_AGENT = String.raw`
require 'base64'
require 'open3'
require 'timeout'
Process.setrlimit(:CORE, 0)
Timeout.timeout(8) do
  data = STDIN.gets(4097)
  begin
    raise unless data && data.end_with?("\n") && data.bytesize <= 4096
    key = Base64.strict_decode64(data.chomp)
    raise unless key =~ /\A-{5}BEGIN OPENSSH PRIVATE KEY-{5}\n[a-zA-Z0-9+\/=\n]+\n-{5}END OPENSSH PRIVATE KEY-{5}\n?\z/
    _, _, status = Open3.capture3('/usr/bin/ssh-add', '-t', ENV.fetch('KEY_TTL'),
      '-', stdin_data: key)
    raise unless status.success?
  ensure
    data&.clear
    key&.clear
  end
end
`;

export const READER = ['/usr/bin/ruby', '--disable-gems', '-e', ACCESS, '--'];

export function withAgent(script: string, lifetime: number) {
  return [
    '-t',
    String(lifetime),
    '/usr/bin/ruby',
    '--disable-gems',
    '-e',
    LOAD_AGENT + script,
    '--',
  ];
}

export function writeIdentity(
  pipe: NodeJS.WritableStream,
  kind: 'github-read'
) {
  const data = deviceRead(kind);
  try {
    pipe.write(data, () => {
      data.fill(0);
    });
    pipe.write('\n');
  } catch (error) {
    data.fill(0);
    throw error;
  }
}

const execute = promisify(execFile);
/** How `ACCESS` ends when GitHub does not let this Mac in. */
const DENIED = 77;
async function access(
  feed: Pick<OwnerFeed, 'repository' | 'hostKey'>,
  mode: 'offer' | 'chunks' | 'tip',
  dir: string,
  ...args: string[]
) {
  // It connects in a process of its own, so Offline mode waits for its end.
  if (!mayBegin()) throw new Error('Offline mode');
  const ended = begins();
  const ttl = mode === 'chunks' ? 480 : 35;
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      '/usr/bin/ssh-agent',
      [
        ...withAgent(ACCESS, ttl),
        feed.repository,
        feed.hostKey,
        mode,
        dir,
        ...args,
      ],
      {
        cwd: '/',
        env: { LC_ALL: 'C', PATH: '/usr/bin:/bin', KEY_TTL: String(ttl) },
        timeout: (ttl + 10) * 1000,
        maxBuffer: 8192,
      },
      (error, output) =>
        error
          ? reject(new CheckFault(error.code === DENIED ? 'blocked' : 'server'))
          : resolve(output)
    );
    const input = child.stdin!;
    input.on('error', reject);
    try {
      writeIdentity(input, 'github-read');
    } catch {
      // This Mac has no key that it may use.
      reject(new CheckFault('blocked'));
    } finally {
      input.end();
    }
  }).finally(ended);
  if (!/^[a-f0-9]{40}\n$/.test(stdout)) throw new CheckFault('server');
  return stdout.trim();
}

function verified(bytes: Buffer, signature: Buffer, publicKey: string) {
  try {
    return approved(bytes, signature, publicKey, process.arch, Date.now());
  } catch (error) {
    throw error instanceof OfferExpired ? error : new CheckFault('refused');
  }
}

export async function latest(root: string, feed: OwnerFeed): Promise<Offer> {
  directory(root);
  const dir = await mkdtemp(join(root, '.offer-'));
  try {
    const tip = await access(feed, 'offer', dir);
    const record = verified(
      await readFile(join(dir, 'offer.json')),
      await readFile(join(dir, 'offer.sig')),
      feed.approvalPem
    );
    const { repository, hostKey } = feed;
    const authority = { repository, hostKey, tip, expires: record.expires };
    await stillOffered(authority);
    return { record, authority };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function download(dir: string, { record, authority }: Offer) {
  return access(
    authority,
    'chunks',
    dir,
    authority.tip,
    record.cipher.sha256,
    String(record.cipher.size)
  );
}

export async function stillOffered(authority: Authorisation) {
  requireUpdate(
    authority.expires > Date.now() &&
      (await access(authority, 'tip', '', authority.tip)) === authority.tip &&
      authority.expires > Date.now()
  );
}

export async function decrypt(
  age: string,
  expected: string,
  cipher: string,
  zip: string
) {
  const env = { LC_ALL: 'C', PATH: '/usr/bin:/bin' };
  requireUpdate(
    age === join(process.resourcesPath, 'updates/age') &&
      signedAgeDigest(age) === expected
  );
  await execute(
    '/usr/bin/codesign',
    ['--verify', '--strict', '-R', requirement(ID + '.age'), age],
    { env, timeout: 20_000, maxBuffer: 4096 }
  );
  requireUpdate(signedAgeDigest(age) === expected);
  await decryptDevice(cipher, zip);
}
