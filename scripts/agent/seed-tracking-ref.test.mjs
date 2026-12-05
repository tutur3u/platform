import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = process.env.SEED_UNDER_TEST
  ? resolve(process.env.SEED_UNDER_TEST)
  : fileURLToPath(new URL('./seed-tracking-ref.sh', import.meta.url));
const fixtures = mkdtempSync(join(tmpdir(), 'seed-tracking-ref-'));
after(() => rmSync(fixtures, { recursive: true, force: true }));
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ALLOW_PROTOCOL: 'file:ssh',
  GIT_AUTHOR_NAME: 'Synthetic fixture',
  GIT_AUTHOR_EMAIL: 'fixture@invalid',
  GIT_COMMITTER_NAME: 'Synthetic fixture',
  GIT_COMMITTER_EMAIL: 'fixture@invalid',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  LC_ALL: 'C',
};
const trackingRef = 'refs/remotes/origin/main';
const quarantine = 'refs/f1086-quarantine';
const unknown = 'f'.repeat(40);

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function createRepo(path, ...args) {
  git(
    fixtures,
    '-c',
    'init.defaultObjectFormat=sha1',
    'init',
    '-q',
    ...args,
    path
  );
  return path;
}
function commit(repo, message) {
  appendFileSync(join(repo, 'fixture'), message + '\n');
  git(repo, 'add', 'fixture');
  git(repo, 'commit', '-qm', message);
  return git(repo, 'rev-parse', 'HEAD');
}
const upstream = createRepo(join(fixtures, 'upstream'), '-b', 'main');
const c0 = commit(upstream, 'c0');
const c1 = commit(upstream, 'c1');
const c2 = commit(upstream, 'c2');
const c3 = commit(upstream, 'c3');
git(upstream, 'checkout', '-qb', 'fork', c1);
const fork = commit(upstream, 'fork');
git(upstream, 'checkout', '-q', 'main');
const tags = new Map([
  [c0, 'c0'],
  [c1, 'c1'],
  [c2, 'c2'],
  [c3, 'c3'],
  [fork, 'fork'],
]);
for (const [sha, tag] of tags) git(upstream, 'tag', tag, sha);

function scenario({ current = c1, source = c3, extra = [] } = {}) {
  const dir = mkdtempSync(join(fixtures, 'case-'));
  const repo = createRepo(join(dir, 'local'), '-b', 'main');
  const mirror = createRepo(join(dir, 'mirror'), '--bare', '-b', 'main');
  const pinned = join(dir, 'pinned');
  git(
    repo,
    'fetch',
    '-q',
    '--no-tags',
    '--update-head-ok',
    upstream,
    'refs/tags/c0:refs/heads/main',
    'refs/tags/c1:refs/heads/pinned-base'
  );
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'worktree', 'add', '-q', '--detach', pinned, c1);
  if (current)
    git(
      repo,
      'fetch',
      '-q',
      '--no-tags',
      upstream,
      `refs/tags/${tags.get(current)}:${trackingRef}`
    );
  for (const sha of extra)
    git(
      repo,
      'fetch',
      '-q',
      '--no-tags',
      upstream,
      `refs/tags/${tags.get(sha)}:refs/fixture/${tags.get(sha)}`
    );
  git(mirror, 'fetch', '-q', upstream, '+refs/heads/*:refs/heads/*');
  if (source) git(mirror, 'update-ref', 'refs/heads/main', source);
  else git(mirror, 'update-ref', '-d', 'refs/heads/main');
  return { dir, repo, mirror, pinned };
}
function pins({ repo, pinned }) {
  return [
    git(pinned, 'rev-parse', 'HEAD'),
    git(repo, 'rev-parse', 'pinned-base'),
    git(repo, 'rev-parse', 'main'),
  ];
}
function track(repo) {
  return git(repo, 'for-each-ref', '--format=%(objectname)', trackingRef);
}
function quarantineRefs(repo) {
  return git(
    repo,
    'for-each-ref',
    '--format=%(refname) %(objectname)',
    quarantine
  );
}
function args(f, source, canonical) {
  return [
    script,
    '--repo',
    f.repo,
    '--source',
    source,
    '--canonical-sha',
    canonical,
  ];
}
function check(
  f,
  { code, final, source = f.mirror, canonical = c3, status, gitEnv = {} }
) {
  const before = quarantineRefs(f.repo);
  assert.deepEqual(pins(f), [c1, c1, c0]);
  const result = spawnSync('bash', args(f, source, canonical), {
    encoding: 'utf8',
    env: { ...env, ...gitEnv },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, code, result.stdout + result.stderr);
  assert.equal(track(f.repo), final);
  assert.deepEqual(pins(f), [c1, c1, c0]);
  assert.equal(quarantineRefs(f.repo), before);
  if (status) assert.match(result.stdout, status);
}

// Use a committed reference-transaction hook once to model competing Git writers.
function changeRefDuring(f, match, ref, sha) {
  writeFileSync(
    join(f.repo, '.git', 'hooks', 'reference-transaction'),
    [
      '#!/bin/sh',
      '[ "$1" = committed ] || exit 0',
      `grep -qF '${match}' || exit 0`,
      '[ -e .git/fixture-hook-fired ] && exit 0',
      ': > .git/fixture-hook-fired',
      `git update-ref '${ref}' '${sha}'`,
      '',
    ].join('\n'),
    { mode: 0o700 }
  );
}
function legacyRemote(f, directory, name) {
  const root = join(f.repo, '.git', directory);
  mkdirSync(root, { recursive: true });
  const content =
    directory === 'remotes'
      ? `URL: ${f.mirror}\nPull: +refs/heads/main:${trackingRef}\n`
      : `${f.mirror}#main\n`;
  writeFileSync(join(root, name), content);
}

test('Git control: empty refmap stops an opportunistic rewind', () => {
  const f = scenario({ current: c3, source: c1 });
  git(f.repo, 'remote', 'add', 'origin', f.mirror);
  git(
    f.repo,
    'fetch',
    '-q',
    '--no-tags',
    'origin',
    '+refs/heads/main:refs/fixture/first'
  );
  assert.equal(track(f.repo), c1);
  git(f.repo, 'update-ref', trackingRef, c3);
  git(
    f.repo,
    'fetch',
    '-q',
    '--no-tags',
    '--refmap=',
    'origin',
    '+refs/heads/main:refs/fixture/second'
  );
  assert.equal(track(f.repo), c3);
});

const basicCases = [
  ['normal fast-forward', {}, { code: 0, final: c3 }],
  [
    'forward beyond the canonical pin',
    {},
    { code: 0, final: c3, canonical: c2 },
  ],
  ['already current', { current: c3 }, { code: 0, final: c3 }],
  [
    'keep a newer tracking ref when mirror is stale',
    { current: c3, source: c1 },
    { code: 0, final: c3 },
  ],
  ['initial seed', { current: null }, { code: 0, final: c3 }],
  [
    'initial seed from stale mirror with unknown canonical object',
    { current: null, source: c1 },
    { code: 24, final: '' },
  ],
  [
    'initial seed from stale mirror with known canonical object',
    { current: null, source: c1, extra: [c3] },
    { code: 23, final: '' },
  ],
  [
    'forward candidate below canonical pin',
    { source: c2 },
    { code: 24, final: c1 },
  ],
  [
    'mirror does not advertise target branch',
    { source: null },
    { code: 20, final: c1 },
  ],
  ['diverged mirror', { current: c2, source: fork }, { code: 22, final: c2 }],
  [
    'invalid canonical SHA is a usage error',
    {},
    { code: 2, final: c1, canonical: 'nothex' },
  ],
  [
    'stale mirror leaves tracking ref behind canonical',
    { current: c2, source: c1, extra: [c3] },
    { code: 27, final: c2, status: /status=behind-canonical .*ref-written=no/ },
  ],
  [
    'stale mirror and tracking ref agree below canonical',
    { source: c1, extra: [c3] },
    { code: 27, final: c1, status: /status=behind-canonical/ },
  ],
  [
    'retained tracking ref off canonical',
    { current: fork, source: c1, extra: [c3] },
    { code: 28, final: fork, status: /status=off-canonical/ },
  ],
  [
    'unchanged tracking ref off canonical',
    { current: fork, source: fork, extra: [c3] },
    { code: 28, final: fork, status: /status=off-canonical/ },
  ],
  [
    'unchanged tracking ref with unknown canonical SHA',
    { current: c2, source: c2 },
    {
      code: 24,
      final: c2,
      canonical: unknown,
      status: /status=canonical-unknown/,
    },
  ],
  [
    'retained tracking ref with unknown canonical SHA',
    { current: c2, source: c1 },
    {
      code: 24,
      final: c2,
      canonical: unknown,
      status: /status=canonical-unknown/,
    },
  ],
  [
    'advanced result proves final ancestry',
    {},
    {
      code: 0,
      final: c3,
      canonical: c2,
      status: new RegExp(
        `status=advanced .*ref-written=yes .*final=${c3} canonical=${c2}`
      ),
    },
  ],
  [
    'retained result proves final ancestry',
    { current: c3, source: c1 },
    {
      code: 0,
      final: c3,
      canonical: c2,
      status: new RegExp(
        `status=retained-newer .*ref-written=no .*final=${c3}`
      ),
    },
  ],
  [
    'source cannot be interpreted as a Git option',
    {},
    { code: 2, final: c1, source: '--upload-pack=/usr/bin/false' },
  ],
];
for (const [name, setup, expected] of basicCases) {
  test(name, () => check(scenario(setup), expected));
}

test('unreachable local source fails closed', () => {
  const f = scenario();
  check(f, { code: 21, final: c1, source: join(f.dir, 'absent') });
});
test('simulated SSH failure fails closed without network access', () => {
  check(scenario(), {
    code: 21,
    final: c1,
    source: 'ssh://fixture.invalid/repo',
    gitEnv: { GIT_SSH_COMMAND: '/usr/bin/false' },
  });
});

for (const [name, current, source, remote] of [
  ['origin points at stale mirror', c3, c1, 'origin'],
  ['origin points at current mirror', c1, c3, 'origin'],
  ['another remote maps to origin refs', c3, c1, 'mirror'],
]) {
  test(`refuse named remote: ${name}`, () => {
    const f = scenario({ current, source });
    git(f.repo, 'remote', 'add', remote, f.mirror);
    git(
      f.repo,
      'config',
      `remote.${remote}.fetch`,
      '+refs/heads/*:refs/remotes/origin/*'
    );
    check(f, {
      code: 29,
      final: current,
      source: remote,
      status: /status=source-is-remote-name .*ref-written=no/,
    });
  });
}
for (const [name, match, ref, sha, expected] of [
  [
    'branch changed before write',
    quarantine,
    'refs/heads/user-work',
    c0,
    {
      code: 26,
      final: c1,
      status: /status=invariant-violated .*ref-written=no/,
    },
  ],
  [
    'branch changed after write',
    trackingRef,
    'refs/heads/user-work',
    c0,
    {
      code: 30,
      final: c3,
      status: new RegExp(
        `status=post-write-conflict .*ref-written=yes .*new=${c3}`
      ),
    },
  ],
  [
    'tracking ref moved after write',
    trackingRef,
    trackingRef,
    c1,
    {
      code: 30,
      final: c1,
      status: new RegExp(
        `status=post-write-conflict .*ref-written=yes .*final=${c1}`
      ),
    },
  ],
  [
    'tracking ref moved during fetch',
    quarantine,
    trackingRef,
    c2,
    { code: 25, final: c2, status: /status=cas-lost .*ref-written=no/ },
  ],
]) {
  test(name, () => {
    const f = scenario({ extra: [c2] });
    changeRefDuring(f, match, ref, sha);
    check(f, expected);
  });
}
test('foreign quarantine refs stay intact', () => {
  const f = scenario();
  git(f.repo, 'update-ref', `${quarantine}/origin/main`, c0);
  git(f.repo, 'update-ref', `${quarantine}/run-other/origin/main`, c0);
  check(f, { code: 0, final: c3, status: /status=advanced/ });
});
test('six concurrent runs leave one correct tracking ref and no quarantine refs', async () => {
  const f = scenario();
  const results = await Promise.all(
    Array.from(
      { length: 6 },
      () =>
        new Promise((done, reject) => {
          execFile('bash', args(f, f.mirror, c3), { env }, (error) => {
            if (!error || error.code === 25) done();
            else reject(error);
          });
        })
    )
  );
  assert.equal(results.length, 6);
  assert.equal(track(f.repo), c3);
  assert.equal(quarantineRefs(f.repo), '');
  assert.deepEqual(pins(f), [c1, c1, c0]);
});
for (const directory of ['remotes', 'branches']) {
  test(`refuse a legacy .git/${directory} remote`, () => {
    const f = scenario({ current: c3, source: c1 });
    legacyRemote(f, directory, 'legacy');
    assert.equal(git(f.repo, 'ls-remote', '--get-url', 'legacy'), f.mirror);
    check(f, {
      code: 29,
      final: c3,
      source: 'legacy',
      status: /status=source-is-remote-name .*ref-written=no/,
    });
  });
}
test('refuse legacy remote names Git accepts outside ref syntax', () => {
  const f = scenario({ current: c3, source: c1 });
  for (const name of ['legacy.lock', '.hidden', 'a..b', 'sp ace', 'til~']) {
    legacyRemote(f, 'remotes', name);
    assert.equal(git(f.repo, 'ls-remote', '--get-url', name), f.mirror);
    check(f, {
      code: 29,
      final: c3,
      source: name,
      status: /status=source-is-remote-name .*ref-written=no/,
    });
  }
});
test('replacement refs cannot fake canonical history', () => {
  const f = scenario({ current: fork, source: c1, extra: [c3] });
  git(f.repo, 'replace', '--graft', fork, c3);
  git(f.repo, 'merge-base', '--is-ancestor', c3, fork);
  check(f, {
    code: 28,
    final: fork,
    status: /status=off-canonical .*ref-written=no/,
  });
});
test('a legacy graft file cannot fake canonical history', () => {
  const f = scenario({ current: fork, source: c1, extra: [c3] });
  mkdirSync(join(f.repo, '.git', 'info'), { recursive: true });
  writeFileSync(join(f.repo, '.git', 'info', 'grafts'), `${fork} ${c3}\n`);
  git(f.repo, 'merge-base', '--is-ancestor', c3, fork);
  check(f, {
    code: 28,
    final: fork,
    status: /status=off-canonical .*ref-written=no/,
  });
});
