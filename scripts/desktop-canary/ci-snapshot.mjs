import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  OWNER_POLICY,
  publicFeed,
} from '../../apps/desktop/app/src/main/private-update/owner.ts';
import { get } from './ci-main.mjs';
import { buildNumber } from './ci-pin.mjs';
import { requireDelivery } from './owner-switches.mjs';
import { approved } from '../../apps/desktop/app/src/main/private-update/approval.ts';
import {
  authorize,
  candidate,
  chunkSize,
  describe,
  hash,
  requireOwner,
} from './ci-approval.mjs';

const ref = 'refs/heads/main';
/** The feed is shut: this is its only file. */
export const WITHDRAWN = 'withdrawn';
/** It is open again and has offered nothing since: this is its only file. */
export const REOPENED = 'reopened';
const sha = /^[a-f0-9]{40}$/;
const part = (record, i) => record.cipher.sha256 + '/' + i;

// A repository-scoped deploy key cannot query repository metadata. Check
// immutable ID, private visibility, Actions and key scope at provisioning.
// A 404 only means the slug is not visible to this anonymous request.
export function feedTarget(env) {
  const { CANARY_FEED_REPO: slug, CANARY_FEED_HOST_KEY: host } = env;
  requireOwner(
    typeof slug === 'string' &&
      /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_-]{1,100}$/.test(slug) &&
      slug.toLowerCase() !== 'tutur3u/platform' &&
      typeof host === 'string' &&
      /^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(host)
  );
  const wire = Buffer.from(host.slice(12), 'base64');
  requireOwner(
    wire.subarray(0, 19).toString('hex') ===
      '0000000b7373682d6564323535313900000020'
  );
  return {
    url: 'git@github.com:' + slug + '.git',
    visibility: 'https://api.github.com/repos/' + slug,
    knownHosts: 'github.com ' + host + '\n',
  };
}

export function pinnedTarget(env, pin = OWNER_POLICY) {
  const target = feedTarget(env);
  // Secret transport can remove the final LF. Accept only that difference
  // from one canonical public SPKI, never a private key or extra PEM block.
  const input = env.CANARY_APPROVAL_PUBLIC;
  requireOwner(
    typeof input === 'string' &&
      input.startsWith('-----BEGIN PUBLIC KEY-----\n') &&
      input.length <= 2048
  );
  const key = createPublicKey(input);
  requireOwner(key.asymmetricKeyType === 'ed25519');
  const approvalPem = key.export({ type: 'spki', format: 'pem' });
  requireOwner(input === approvalPem || input + '\n' === approvalPem);
  publicFeed(
    Buffer.from(
      JSON.stringify({
        repository: env.CANARY_FEED_REPO,
        hostKey: env.CANARY_FEED_HOST_KEY,
        approvalPem,
      })
    ),
    pin
  );
  return target;
}

export async function checkVisibility(target, request = fetch) {
  const response = await request(target.visibility, {
    method: 'GET',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  await response.body?.cancel();
  requireOwner(response.status === 404 && !response.redirected);
}

export function readHead(text) {
  if (text === '') return '';
  const rows = text.replace(/\n$/, '').split('\n');
  const head = rows[1]?.split('\t')[0];
  requireOwner(
    rows.length === 3 &&
      rows[0] === 'ref: ' + ref + '\tHEAD' &&
      sha.test(head) &&
      rows[1] === head + '\tHEAD' &&
      rows[2] === head + '\t' + ref
  );
  return head;
}

/** The tip of main alone. No other branch or tag can hold up a withdrawal. */
export function readTip(text) {
  if (text === '') return '';
  const [, tip] = /^([a-f0-9]{40})\trefs\/heads\/main\n$/.exec(text) ?? [];
  requireOwner(tip);
  return tip;
}

// Historical metadata is used exclusively to retain the previous blobs and
// enforce increasing builds. An expired record can never become the new offer.
function historical(store, publicKey, now) {
  const bytes = store.read('offer.json', 4096);
  const signature = store.read('offer.sig', 64);
  const { expires } = JSON.parse(bytes.toString('utf8'));
  requireOwner(
    Number.isSafeInteger(expires) && expires > 0 && expires <= now + 86400000
  );
  const prior = approved(
    bytes,
    signature,
    publicKey,
    'arm64',
    Math.min(now, expires - 1)
  );
  return { bytes, signature, prior };
}

function retain(store, publicKey, next, now) {
  const { bytes, signature, prior } = historical(store, publicKey, now);
  requireOwner(
    prior.source !== next.source &&
      Number(prior.pin.build) < Number(next.pin.build)
  );
  const digest = createHash('sha256');
  for (const [i, expected] of prior.cipher.chunks.entries()) {
    const path = part(prior, i);
    const bytes = store.read(path, chunkSize);
    requireOwner(
      bytes.length === Math.min(chunkSize, prior.cipher.size - i * chunkSize) &&
        hash(bytes) === expected
    );
    digest.update(bytes);
    store.add('previous/' + path, bytes);
  }
  requireOwner(digest.digest('hex') === prior.cipher.sha256);
  store.add('previous/offer.json', bytes);
  store.add('previous/offer.sig', signature);
}

/**
 * The commit that the first offer after a withdrawal has to follow. The job
 * compares it on GitHub like the source of an earlier offer. Its number has to be
 * above all that existed when the feed was shut.
 */
function reopenedAfter(store, number) {
  requireOwner(store.names().join() === REOPENED);
  const opened = JSON.parse(store.read(REOPENED, 4096).toString('utf8'));
  const { v, after, build } = opened;
  requireOwner(
    v === 1 &&
      typeof after === 'string' &&
      sha.test(after) &&
      Number.isSafeInteger(build) &&
      Number(number) > build
  );
  return after;
}

// Each store starts with a blank index. No tree entry is copied by name
// from the remote, and no remote checkout or hook is executed.
export function prepareSnapshot(env, store, incoming, now) {
  authorize(env, 'canary-approval');
  const { bytes, signature, file } = incoming;
  const record = approved(
    bytes,
    signature,
    env.CANARY_APPROVAL_PUBLIC,
    'arm64',
    now
  );
  if (store.head) {
    requireOwner(!store.withdrawn && env.CANARY_FEED_BOOTSTRAP !== 'true');
    // What was withdrawn is gone. Nothing of it stands beside the next offer.
    if (store.reopened) reopenedAfter(store, record.pin.build);
    else retain(store, env.CANARY_APPROVAL_PUBLIC, record, now);
  } else {
    requireOwner(env.CANARY_FEED_BOOTSTRAP === 'true');
  }
  const cipher = describe(file, (data, i) => {
    requireOwner(hash(data) === record.cipher.chunks[i]);
    store.add(part(record, i), data);
  });
  requireOwner(
    bytes.equals(Buffer.from(JSON.stringify(candidate(env, cipher, now))))
  );
  store.add('offer.json', bytes);
  store.add('offer.sig', signature);
  return record.expires;
}

export async function replaceSnapshot(
  env,
  store,
  incoming,
  recheck,
  clock = Date.now,
  read = get
) {
  const expiry = prepareSnapshot(env, store, incoming, clock());
  const next = store.commit();
  requireOwner(sha.test(next));
  await recheck();
  requireOwner(store.current() === store.head);
  await requireDelivery(read);
  requireOwner(expiry > clock());
  // GitHub refuses this if the feed has moved, so a withdrawal always wins.
  store.replace(next, store.head);
  requireOwner(store.current() === next);
}

// Use only an already configured publisher identity. Reject includes, URL
// rewrites, hooks, push defaults, credential helpers and extra HTTP headers.
export function checkConfig(keys, author, expected) {
  requireOwner(
    typeof expected === 'string' &&
      /^[a-zA-Z0-9-]{1,39}$/.test(expected) &&
      author === expected &&
      keys.split('\0').sort().join('\0') === '\0user.email\0user.name'
  );
}

// The agent is private to a single Git command. Only ssh-add consumes
// the deploy key on stdin. No private key file or inherited agent is used.
const runGit = [
  'set -eu',
  '/usr/bin/ssh-add -t 300 - >/dev/null 2>&1',
  '/usr/bin/ssh-add -l | /usr/bin/awk \'$NF == "(ED25519)" { n++ } END { exit !(NR == 1 && n == 1) }\'',
  'exec /usr/bin/git "$@" </dev/null',
].join('\n');

export function remoteGit(
  dir,
  config,
  key,
  args,
  execute = execFileSync,
  timeout = 240000
) {
  requireOwner(
    isAbsolute(dir) &&
      /^\/[A-Za-z0-9_./-]+$/.test(dir) &&
      typeof key === 'string' &&
      key.length <= 4096 &&
      /^-----BEGIN OPENSSH PRIVATE KEY-----\n(?:[A-Za-z0-9+/=]{1,80}\n)+-----END OPENSSH PRIVATE KEY-----\n?$/.test(
        key
      )
  );
  const input = Buffer.from(key.endsWith('\n') ? key : key + '\n');
  try {
    return execute(
      '/usr/bin/ssh-agent',
      ['-t', '300', '/bin/sh', '-c', runGit, 'owner-git', ...args],
      {
        cwd: dir,
        timeout,
        maxBuffer: 4096,
        stdio: ['pipe', 'pipe', 'pipe'],
        input,
        env: {
          ...config,
          SSH_ASKPASS_REQUIRE: 'never',
          GIT_SSH_VARIANT: 'ssh',
          GIT_SSH_COMMAND: [
            '/usr/bin/ssh -F /dev/null -T',
            '-o BatchMode=yes -o ForwardAgent=no -o IdentityFile=none',
            '-o PreferredAuthentications=publickey -o HostKeyAlgorithms=ssh-ed25519',
            '-o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null',
            '-o UpdateHostKeys=no -o UserKnownHostsFile=' +
              join(dir, 'known_hosts'),
            '-o ConnectTimeout=15 -o ServerAliveInterval=10 -o ServerAliveCountMax=2',
          ].join(' '),
        },
      }
    );
  } catch {
    // Do not relay subprocess output or key diagnostics to the workflow.
    throw new Error('Private feed SSH operation failed');
  } finally {
    input.fill(0);
  }
}

/** `send` runs one Git command against the feed. Tests use a local one. */
export function bareStore(dir, target, mode, env, send = remoteGit) {
  const { url, knownHosts } = target;
  // A withdrawal moves a few hundred bytes. It asks again instead of waiting.
  const patience = mode === 'withdraw' ? 30000 : 240000;
  const writer = mode !== 'check';
  const identity = writer ? join(dir, 'publisher.gitconfig') : '/dev/null';
  writeFileSync(join(dir, 'known_hosts'), knownHosts, {
    flag: 'wx',
    mode: 0o600,
  });
  const config = {
    PATH: '/usr/bin:/bin',
    HOME: dir,
    LC_ALL: 'C',
    GIT_CONFIG_GLOBAL: identity,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'ssh',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
  };
  const git = (args, { input, maxBuffer } = {}) =>
    execFileSync('/usr/bin/git', args, {
      cwd: dir,
      env: config,
      timeout: 240000,
      maxBuffer: maxBuffer ?? 4096,
      stdio: ['pipe', 'pipe', 'pipe'],
      input,
    });
  const remote = (args) => {
    requireOwner(
      ['ls-remote', 'fetch'].includes(args[0]) || (writer && args[0] === 'push')
    );
    return send(
      dir,
      config,
      env.CANARY_FEED_WRITE_KEY,
      args,
      undefined,
      patience
    );
  };
  const text = (args, options) => git(args, options).toString('utf8').trim();
  if (writer) {
    requireOwner(
      typeof env.CANARY_PUBLISHER_CONFIG === 'string' &&
        env.CANARY_PUBLISHER_CONFIG.length <= 1024
    );
    writeFileSync(identity, env.CANARY_PUBLISHER_CONFIG, {
      flag: 'wx',
      mode: 0o600,
    });
    checkConfig(
      git([
        'config',
        '--global',
        '--no-includes',
        '--null',
        '--name-only',
        '--list',
      ]).toString('utf8'),
      text(['config', '--global', '--no-includes', '--get', 'user.name']),
      env.CANARY_PUBLISHER_NAME
    );
  }
  git(['init', '--bare', '--quiet', '--template=']);
  requireOwner(text(['ls-remote', '--get-url', url]) === url);
  const current = () =>
    mode === 'withdraw'
      ? readTip(remote(['ls-remote', url, ref]).toString('utf8'))
      : readHead(remote(['ls-remote', '--symref', url]).toString('utf8'));
  // A withdrawal reads the head itself, again before each try.
  const head = mode === 'withdraw' ? null : current();
  if (head) {
    remote([
      'fetch',
      '--quiet',
      '--no-tags',
      '--depth=1',
      '--no-recurse-submodules',
      url,
      ref,
    ]);
    requireOwner(text(['rev-parse', 'FETCH_HEAD']) === head);
  }
  const holds = (path) => Boolean(head) && text(['ls-tree', head, path]) !== '';
  const reader = {
    head,
    current,
    withdrawn: holds(WITHDRAWN),
    reopened: holds(REOPENED),
    names: () => text(['ls-tree', '--name-only', head]).split('\n'),
    read: (path, maxBuffer) =>
      git(['cat-file', 'blob', head + ':' + path], { maxBuffer }),
  };
  if (!writer) return reader;
  return {
    ...reader,
    add(path, input) {
      const oid = text(['hash-object', '-w', '--stdin'], { input });
      requireOwner(sha.test(oid));
      git([
        'update-index',
        '--add',
        '--cacheinfo',
        '100644,' + oid + ',' + path,
      ]);
    },
    commit() {
      const tree = text(['write-tree']);
      requireOwner(sha.test(tree));
      return text([
        'commit-tree',
        tree,
        '-m',
        'chore: refresh private Canary snapshot',
      ]);
    },
    replace(next, expected) {
      remote([
        'push',
        '--quiet',
        '--force-with-lease=' + ref + ':' + expected,
        url,
        next + ':' + ref,
      ]);
    },
  };
}

export function currentHead(env, store, now) {
  // SHA ordering has no ancestry semantics. The subsequent platform check
  // must prove the signed source is a strict ancestor before approval.
  requireOwner(
    typeof env.CANARY_SOURCE === 'string' && sha.test(env.CANARY_SOURCE)
  );
  if (!store.head) {
    requireOwner(store.head === '' && env.CANARY_FEED_BOOTSTRAP === 'true');
    return { head: 'empty', source: null };
  }
  requireOwner(
    sha.test(store.head) &&
      !store.withdrawn &&
      env.CANARY_FEED_BOOTSTRAP !== 'true'
  );
  if (store.reopened) {
    const number = buildNumber(env.GITHUB_RUN_NUMBER);
    // verifyProgression demands a source that is strictly newer than this one.
    return { head: store.head, source: reopenedAfter(store, number) };
  }
  const { prior } = historical(store, env.CANARY_APPROVAL_PUBLIC, now);
  requireOwner(
    prior.source !== env.CANARY_SOURCE &&
      Number(prior.pin.build) < Number(buildNumber(env.GITHUB_RUN_NUMBER))
  );
  return { head: store.head, source: prior.source };
}

export function requireCheckedHead(env, head) {
  requireOwner(
    (head === '' || sha.test(head)) &&
      (head === '' ? 'empty' : head) === env.CANARY_CHECKED_HEAD &&
      (head === '') === (env.CANARY_FEED_BOOTSTRAP === 'true')
  );
}

async function withFeed(env, mode, use) {
  authorize(env, 'canary-approval');
  requireOwner(
    env.CANARY_FEED_REPLACE === 'true' &&
      !env.CANARY_APPROVAL_KEY &&
      !env.CANARY_SIGNING_AGE_KEY &&
      isAbsolute(env.RUNNER_TEMP)
  );
  const target = pinnedTarget(env);
  await checkVisibility(target);
  const dir = mkdtempSync(join(env.RUNNER_TEMP, 'owner-feed-'));
  try {
    const store = bareStore(dir, target, mode, env);
    return await use(store, () => checkVisibility(target));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkCurrent(env) {
  return withFeed(env, 'check', async (store, recheck) => {
    const current = currentHead(env, store, Date.now());
    await recheck();
    requireOwner(store.current() === store.head);
    return current;
  });
}

export async function publish(env, incoming) {
  return withFeed(env, 'publish', (store, recheck) => {
    requireCheckedHead(env, store.head);
    return replaceSnapshot(env, store, incoming, recheck);
  });
}
