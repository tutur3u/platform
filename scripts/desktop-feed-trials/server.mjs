// The feed of a trial: a git server on this Mac alone, at an address that
// no other computer reaches. For the length of the test this Mac takes it for
// github.com, so the app uses its own way to its feed, unchanged. The real
// github.com has another host key, and each side refuses the key of the other.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('Hosted Macs only');

export const REPOSITORY = 'update-trial/feed';
export const FEED = '/private/tmp/update-trial-feed';
const ADDRESS = '127.0.0.2';
const HOSTS = '/etc/hosts';
const LINE = `${ADDRESS} github.com # update trial`;
const place = (...names) => join(FEED, ...names);
/** GitHub publishes it: https://api.github.com/meta */
export const GITHUB =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

// No command gets a variable of the job, so none of them can see a secret.
const env = { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
const options = { encoding: 'utf8', env, stdio: 'pipe', timeout: 60_000 };
const run = (command, ...args) => execFileSync(command, args, options);
const works = (command, ...args) =>
  spawnSync(command, args, { ...options, stdio: 'ignore' }).status === 0;
const toHosts = (text) =>
  execFileSync('sudo', ['tee', HOSTS], { ...options, input: text });

/**
 * The plan names a feed, a request and what comes from that request on: another
 * feed, no answer (cut), half an answer (half) or silence (hang). The requests
 * of the updater come one after the other, so each has its number.
 */
const serve = (git) => `#!/bin/sh
f=${FEED}
[ "$SSH_ORIGINAL_COMMAND" = "git-upload-pack '${REPOSITORY}.git'" ] || exit 1
read feed from next < $f/plan
n=$(($(cat $f/served/count 2>/dev/null || echo 0) + 1))
echo $n > $f/served/count
[ $n -ge $from ] && feed=$next
echo "$feed" >> $f/served/list
case $feed in
  cut) exit 1 ;;
  hang) exec sleep 600 ;;
  half) read one rest < $f/plan
    ${git} -c safe.directory='*' upload-pack $f/$one.git | /usr/bin/head -c 9000000
    exit 1 ;;
esac
exec ${git} -c safe.directory='*' upload-pack $f/$feed.git
`;

const config = `ListenAddress ${ADDRESS}:22
HostKey ${place('host/key')}
PidFile ${place('host/pid')}
AuthorizedKeysFile ${place('keys')}
StrictModes no
UsePAM no
AllowUsers git
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitTTY no
DisableForwarding yes
AcceptEnv GIT_PROTOCOL
ForceCommand ${place('serve')}
`;

/** Makes one snapshot, as the publisher of the real feed does. */
export function snapshot(name, files) {
  const repo = place(`${name}.git`);
  rmSync(repo, { recursive: true, force: true });
  const git = (args, input) =>
    execFileSync('/usr/bin/git', [`--git-dir=${repo}`, ...args], {
      ...options,
      env: {
        ...env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'update-trial',
        GIT_AUTHOR_EMAIL: 'update-trial@example.org',
        GIT_COMMITTER_NAME: 'update-trial',
        GIT_COMMITTER_EMAIL: 'update-trial@example.org',
      },
      input,
    }).trim();
  git(['init', '--bare', '--quiet', '--template=', '--initial-branch=main']);
  // As at GitHub, a reader can ask for single files.
  git(['config', 'uploadpack.allowFilter', 'true']);
  git(['config', 'uploadpack.allowAnySHA1InWant', 'true']);
  for (const [path, bytes] of Object.entries(files)) {
    const id = git(['hash-object', '-w', '--stdin'], bytes);
    git(['update-index', '--add', '--cacheinfo', `100644,${id},${path}`]);
  }
  const tree = git(['write-tree']);
  const commit = git(['commit-tree', tree, '-m', `test: ${name}`]);
  git(['update-ref', 'refs/heads/main', commit]);
  run('chmod', '-R', 'a+rX', repo);
  return commit;
}

/** `key` is the private host key. Only the holder of `reader` gets the feed. */
export function startServer(key, reader) {
  if (!/^ssh-ed25519 [A-Za-z0-9+/]{68}$/u.test(reader))
    throw new Error('Expected one public key');
  if (existsSync(FEED) || works('id', 'git'))
    throw new Error('This Mac had a feed before');
  mkdirSync(place('served'), { recursive: true });
  mkdirSync(place('host'), { mode: 0o700 });
  chmodSync(FEED, 0o755);
  // The server writes down there what it gave.
  chmodSync(place('served'), 0o1777);
  writeFileSync(place('host/key'), key, { mode: 0o600 });
  writeFileSync(place('host/config'), config);
  writeFileSync(place('keys'), `restrict ${reader}\n`);
  chmodSync(place('keys'), 0o644);
  writeFileSync(place('serve'), serve(run('xcrun', '-f', 'git').trim()));
  chmodSync(place('serve'), 0o755);
  plan('none');
  const user = (name, value) =>
    run('sudo', 'dscl', '.', '-create', '/Users/git', name, value);
  run('sudo', 'dscl', '.', '-create', '/Users/git');
  user('UniqueID', '599');
  user('PrimaryGroupID', '20');
  user('NFSHomeDirectory', '/var/empty');
  user('UserShell', '/bin/sh');
  run('sudo', 'ifconfig', 'lo0', 'alias', ADDRESS);
  run('sudo', '/usr/sbin/sshd', '-f', place('host/config'));
}

const forget = () => {
  works('sudo', 'dscacheutil', '-flushcache');
  works('sudo', 'killall', '-HUP', 'mDNSResponder');
};
export const isRedirected = () =>
  run('dscacheutil', '-q', 'host', '-a', 'name', 'github.com').includes(
    ADDRESS
  );

export function redirect() {
  const text = readFileSync(HOSTS, 'utf8');
  if (/github\.com/u.test(text)) throw new Error('Redirected before');
  toHosts(`${text.replace(/\n?$/u, '\n')}${LINE}\n`);
  forget();
  if (!isRedirected()) throw new Error('Not redirected');
}

/** Runs after every test. True: this Mac has the real github.com, and no feed. */
export function stopServer() {
  const text = readFileSync(HOSTS, 'utf8');
  if (text.includes(LINE)) toHosts(text.replace(`${LINE}\n`, ''));
  forget();
  if (existsSync(place('host/pid')))
    works('sudo', 'kill', run('sudo', 'cat', place('host/pid')).trim());
  works('sudo', 'ifconfig', 'lo0', '-alias', ADDRESS);
  works('sudo', 'dscl', '.', '-delete', '/Users/git');
  works('sudo', 'rm', '-rf', FEED);
  return (
    !readFileSync(HOSTS, 'utf8').includes('github.com') &&
    !isRedirected() &&
    !existsSync(FEED) &&
    !works('id', 'git')
  );
}

/** What the feed answers from now on. The count of requests starts again. */
export function plan(feed, from = 1_000_000, next = feed) {
  if (existsSync(place('served/list')))
    run('sudo', 'rm', '-f', place('served/list'), place('served/count'));
  // In one piece, as a request may come at any time.
  writeFileSync(place('plan.new'), `${feed} ${from} ${next}\n`);
  chmodSync(place('plan.new'), 0o644);
  renameSync(place('plan.new'), place('plan'));
}

/**
 * The offer leaves the feed, as a withdrawal does it. The old files stay, as at
 * GitHub, for whoever knows their names.
 */
export function withdrawn(name) {
  const gone = snapshot('gone', { withdrawn: 'disabled\n' });
  const repo = place(`${name}-withdrawn.git`);
  rmSync(repo, { recursive: true, force: true });
  run('cp', '-R', place(`${name}.git`), repo);
  const git = (...args) => run('/usr/bin/git', `--git-dir=${repo}`, ...args);
  git('fetch', '--quiet', place('gone.git'), 'main');
  git('update-ref', 'refs/heads/main', gone);
  run('chmod', '-R', 'a+rX', repo);
  return `${name}-withdrawn`;
}

/** What the server gave since the last plan. */
export function served() {
  const list = place('served/list');
  if (!existsSync(list)) return [];
  return readFileSync(list, 'utf8').trim().split('\n');
}

/**
 * Whether ssh goes on to the sign-in with this host key, with the options of the
 * app. Nobody has a key here, so a server that is trusted refuses the sign-in.
 */
export function trusts(hostKey) {
  const folder = mkdtempSync(join(tmpdir(), 'trusts-'));
  try {
    const known = join(folder, 'known_hosts');
    writeFileSync(known, `github.com ${hostKey}\n`);
    const { stderr } = spawnSync(
      '/usr/bin/ssh',
      [
        ...['-F', '/dev/null', '-T', '-o', 'BatchMode=yes'],
        ...['-o', 'ConnectTimeout=10', '-o', 'IdentityFile=none'],
        ...['-o', 'StrictHostKeyChecking=yes'],
        ...['-o', 'GlobalKnownHostsFile=/dev/null'],
        ...['-o', 'HostKeyAlgorithms=ssh-ed25519'],
        ...['-o', `UserKnownHostsFile=${known}`, 'git@github.com'],
      ],
      options
    );
    if (/Host key verification failed/u.test(stderr)) return false;
    if (/Permission denied/u.test(stderr)) return true;
    throw new Error('The server did not answer');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
