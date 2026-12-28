import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
const sha = /^[a-f0-9]{40}$/;
const repository = /^[a-zA-Z0-9-]+\/[a-zA-Z0-9_-]+$/;
const part = (record, i) => record.cipher.sha256 + '/' + i;

export function privateTarget(env, info) {
  requireOwner(
    typeof env.CANARY_FEED_REPO === 'string' &&
      repository.test(env.CANARY_FEED_REPO) &&
      env.CANARY_FEED_REPO.toLowerCase() !== 'tutur3u/platform' &&
      info.full_name === env.CANARY_FEED_REPO &&
      Number.isSafeInteger(info.id) &&
      info.id > 0 &&
      String(info.id) === env.CANARY_FEED_ID &&
      info.default_branch === 'main' &&
      info.private === true &&
      info.visibility === 'private' &&
      info.fork === false &&
      info.archived === false &&
      info.disabled === false &&
      info.permissions?.push === true
  );
  return 'https://github.com/' + info.full_name + '.git';
}

export function readHead(text) {
  if (text === '') return '';
  const [head, name] = text.split('\t');
  requireOwner(sha.test(head) && name === ref && text === head + '\t' + ref);
  return head;
}

// Historical metadata is used exclusively to retain the previous blobs and
// enforce increasing builds. An expired record can never become the new offer.
function retain(store, publicKey, next, now) {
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
  requireOwner(Number(prior.pin.build) < Number(next.pin.build));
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

// Each store starts with a blank index. No tree entry is copied by name
// from the remote, and no remote checkout or hook is executed.
export function prepareSnapshot(env, store, incoming, now) {
  if (!incoming) {
    authorize(env, 'canary-withdraw');
    requireOwner(store.head === env.CANARY_EXPECTED_HEAD);
    store.add('withdrawn', Buffer.from('disabled\n'));
    return;
  }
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
    retain(store, env.CANARY_APPROVAL_PUBLIC, record, now);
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
  clock = Date.now
) {
  const expiry = prepareSnapshot(env, store, incoming, clock());
  const next = store.commit();
  requireOwner(sha.test(next));
  await recheck();
  requireOwner(store.current() === store.head);
  if (incoming) requireOwner(expiry > clock());
  store.replace(next);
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

function bareStore(dir, url, token, withdrawing, env) {
  const identity = join(dir, 'publisher.gitconfig');
  requireOwner(
    typeof env.CANARY_PUBLISHER_CONFIG === 'string' &&
      env.CANARY_PUBLISHER_CONFIG.length <= 1024
  );
  writeFileSync(identity, env.CANARY_PUBLISHER_CONFIG, {
    flag: 'wx',
    mode: 0o600,
  });
  const git = (args, { input, maxBuffer, remote = false } = {}) => {
    const env = {
      PATH: '/usr/bin:/bin',
      HOME: process.env.HOME,
      LC_ALL: 'C',
      GIT_CONFIG_GLOBAL: identity,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_ALLOW_PROTOCOL: 'https',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_REPLACE_OBJECTS: '1',
    };
    if (remote) {
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
      env.GIT_CONFIG_VALUE_0 =
        'Authorization: Basic ' +
        Buffer.from('x-access-token:' + token).toString('base64');
    }
    return execFileSync(
      '/usr/bin/git',
      [
        '-c',
        'credential.helper=',
        '-c',
        'http.followRedirects=false',
        '-c',
        'http.sslVerify=true',
        ...args,
      ],
      {
        cwd: dir,
        env,
        timeout: 240000,
        maxBuffer: maxBuffer ?? 4096,
        stdio: ['pipe', 'pipe', 'pipe'],
        input,
      }
    );
  };
  const text = (args, options) => git(args, options).toString('utf8').trim();
  const config = git([
    'config',
    '--global',
    '--no-includes',
    '--null',
    '--name-only',
    '--list',
  ]).toString('utf8');
  checkConfig(
    config,
    text(['config', '--global', '--no-includes', '--get', 'user.name']),
    env.CANARY_PUBLISHER_NAME
  );
  git(['init', '--bare', '--quiet', '--template=']);
  requireOwner(text(['ls-remote', '--get-url', url]) === url);
  const current = () =>
    readHead(text(['ls-remote', '--refs', url], { remote: true }));
  const head = current();
  if (head && !withdrawing) {
    git(
      [
        'fetch',
        '--quiet',
        '--no-tags',
        '--depth=1',
        '--no-recurse-submodules',
        url,
        ref,
      ],
      { remote: true }
    );
    requireOwner(text(['rev-parse', 'FETCH_HEAD']) === head);
  }
  return {
    head,
    current,
    withdrawn:
      !withdrawing &&
      head !== '' &&
      text(['ls-tree', head, 'withdrawn']) !== '',
    read: (path, maxBuffer) =>
      git(['cat-file', 'blob', head + ':' + path], { maxBuffer }),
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
    replace(next) {
      git(
        [
          'push',
          '--quiet',
          '--force-with-lease=' + ref + ':' + head,
          url,
          next + ':' + ref,
        ],
        { remote: true }
      );
    },
  };
}

export async function publish(env, incoming) {
  authorize(env, incoming ? 'canary-approval' : 'canary-withdraw');
  requireOwner(
    env.CANARY_FEED_REPLACE === 'true' &&
      repository.test(env.CANARY_FEED_REPO ?? '') &&
      /^[a-zA-Z0-9_]{20,1024}$/.test(env.CANARY_FEED_TOKEN ?? '')
  );
  const target = async () => {
    const response = await fetch(
      'https://api.github.com/repos/' + env.CANARY_FEED_REPO,
      {
        headers: { Authorization: 'Bearer ' + env.CANARY_FEED_TOKEN },
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      }
    );
    requireOwner(response.status === 200);
    return privateTarget(env, await response.json());
  };
  const url = await target();
  const dir = mkdtempSync(join(env.RUNNER_TEMP, 'owner-feed-'));
  try {
    const store = bareStore(dir, url, env.CANARY_FEED_TOKEN, !incoming, env);
    await replaceSnapshot(env, store, incoming, async () => {
      requireOwner((await target()) === url);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
