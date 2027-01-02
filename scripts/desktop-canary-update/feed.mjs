// A feed on this Mac alone, at an address that no other computer reaches. For the
// length of one part this Mac takes it for github.com, so the exchange program of
// the app asks its own way, unchanged. Every key here is made for the one run.
// The real github.com has another host key, and each side refuses the other.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isThere, run, works } from '../desktop-canary/signed-use/mac.mjs';

export const REPOSITORY = 'update-check/feed';
const FEED = '/private/tmp/update-check-feed';
const ADDRESS = '127.0.0.2';
const HOSTS = '/etc/hosts';
const LINE = `${ADDRESS} github.com # update check`;
const place = (...names) => join(FEED, ...names);
const repo = place('feed.git');
const toHosts = (text) =>
  execFileSync('sudo', ['tee', HOSTS], { input: text, stdio: 'pipe' });

const config = `ListenAddress ${ADDRESS}:22
HostKey ${place('host')}
PidFile ${place('pid')}
AuthorizedKeysFile ${place('keys')}
StrictModes no
UsePAM no
AllowUsers git
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitTTY no
DisableForwarding yes
AcceptEnv GIT_PROTOCOL
ForceCommand ${place('serve')}
`;
const serve = (git) => `#!/bin/sh
[ "$SSH_ORIGINAL_COMMAND" = "git-upload-pack '${REPOSITORY}.git'" ] || exit 1
exec ${git} -c safe.directory='*' upload-pack ${repo}
`;

/** One more state of the feed. What was offered before is withdrawn by it. */
export function offer(text) {
  const git = (...args) =>
    run(
      ...['/usr/bin/git', `--git-dir=${repo}`],
      ...['-c', 'user.name=check', '-c', 'user.email=check@example.org'],
      ...args
    ).trim();
  const file = place('text');
  writeFileSync(file, text);
  const id = git('hash-object', '-w', file);
  git('update-index', '--add', '--cacheinfo', `100644,${id},state`);
  const commit = git('commit-tree', git('write-tree'), '-m', 'state');
  git('update-ref', 'refs/heads/main', commit);
  run('chmod', '-R', 'a+rX', repo);
  return commit;
}

const newKey = (name) => {
  const args = ['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', place(name)];
  run('ssh-keygen', ...args);
  return readFileSync(place(`${name}.pub`), 'utf8').trim();
};
const forget = () => {
  works('sudo', 'dscacheutil', '-flushcache');
  works('sudo', 'killall', '-HUP', 'mDNSResponder');
};
const isRedirected = () =>
  run('dscacheutil', '-q', 'host', '-a', 'name', 'github.com').includes(
    ADDRESS
  );

/** Gives the host key of the feed and the file of the key that may read it. */
export function startFeed() {
  const hosts = readFileSync(HOSTS, 'utf8');
  if (isThere(FEED) || works('id', 'git') || hosts.includes('github.com'))
    throw new Error('This Mac had a feed before');
  mkdirSync(FEED);
  chmodSync(FEED, 0o755);
  const hostKey = newKey('host');
  writeFileSync(place('keys'), `restrict ${newKey('reader')}\n`);
  writeFileSync(place('config'), config);
  writeFileSync(place('serve'), serve(run('xcrun', '-f', 'git').trim()));
  chmodSync(place('keys'), 0o644);
  chmodSync(place('serve'), 0o755);
  const bare = ['init', '--bare', '--quiet', '--template=', '-b', 'main', repo];
  run('/usr/bin/git', ...bare);
  const user = (...value) =>
    run('sudo', 'dscl', '.', '-create', '/Users/git', ...value);
  user();
  user('UniqueID', '599');
  user('PrimaryGroupID', '20');
  user('NFSHomeDirectory', '/var/empty');
  user('UserShell', '/bin/sh');
  run('sudo', 'ifconfig', 'lo0', 'alias', ADDRESS);
  run('sudo', '/usr/sbin/sshd', '-f', place('config'));
  toHosts(`${hosts.replace(/\n?$/u, '\n')}${LINE}\n`);
  forget();
  if (!isRedirected()) throw new Error('The feed is not reached');
  return { hostKey, reader: place('reader') };
}

/** Runs in any case. True: nothing of the feed is left on this Mac. */
export function stopFeed() {
  const hosts = readFileSync(HOSTS, 'utf8');
  if (hosts.includes(LINE)) toHosts(hosts.replace(`${LINE}\n`, ''));
  forget();
  if (isThere(place('pid')))
    works('sudo', 'kill', run('sudo', 'cat', place('pid')).trim());
  works('sudo', 'ifconfig', 'lo0', '-alias', ADDRESS);
  works('sudo', 'dscl', '.', '-delete', '/Users/git');
  rmSync(FEED, { recursive: true, force: true });
  return !isRedirected() && !isThere(FEED) && !works('id', 'git');
}
