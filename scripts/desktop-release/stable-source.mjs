import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  openSync,
  closeSync,
  writeFileSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { join } from 'node:path';

function git(dir, args, options = {}) {
  return execFileSync(
    '/usr/bin/git',
    ['--no-replace-objects', '-C', dir, ...args],
    {
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 16 * 1024 * 1024,
      ...options,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    }
  )?.trim();
}

// Transfer only two snapshots and their commit objects, never parent history.
function objects(repo, target, base) {
  for (const id of [target.sha, target.reviewedSource, base])
    assert.match(id, /^[a-f0-9]{40}$/u);
  const trees = git(repo, [
    'rev-list',
    '--objects',
    '--no-object-names',
    target.sha + '^{tree}',
    target.reviewedSource + '^{tree}',
    '^' + base + '^{tree}',
  ]);
  return [
    target.sha,
    target.reviewedSource,
    ...trees.split('\n').filter(Boolean),
  ].sort();
}

export function verifyTrees(repo, target) {
  assert.equal(git(repo, ['rev-parse', target.sha + '^{tree}']), target.tree);
  const parents = git(repo, ['cat-file', 'commit', target.sha])
    .split('\n\n')[0]
    .split('\n');
  assert.ok(parents.includes('parent ' + target.reviewedSource));
  const changes = git(repo, [
    'diff',
    '--no-renames',
    '--name-status',
    target.reviewedSource,
    target.sha,
  ]);
  assert.equal(
    changes,
    'A\tapps/desktop/app/assets/mira-stage/cat.vrm\nA\ttools/dev_launch.py'
  );
  const entries = git(repo, [
    'ls-tree',
    '-r',
    target.sha,
    '--',
    ...Object.keys(target.inputs),
  ]).split('\n');
  assert.equal(entries.length, Object.keys(target.inputs).length);
  for (const entry of entries) assert.match(entry, /^100(644|755) blob /u);
}

export function packSource(repo, target, base, path) {
  verifyTrees(repo, target);
  const input = objects(repo, target, base).join('\n') + '\n';
  const out = openSync(path, 'wx', 0o600);
  try {
    git(repo, ['pack-objects', '--stdout', '--no-reuse-delta', '--threads=1'], {
      input,
      stdio: ['pipe', out, 'pipe'],
    });
  } finally {
    closeSync(out);
  }
}

export function unpackSource(workspace, source, target, base, path) {
  assert.equal(git(workspace, ['rev-parse', 'HEAD']), base);
  git(workspace, ['init', '--quiet', source]);
  const directory = join(source, '.git', 'objects');
  const shared = realpathSync(
    git(workspace, [
      'rev-parse',
      '--path-format=absolute',
      '--git-path',
      'objects',
    ])
  );
  writeFileSync(join(directory, 'info', 'alternates'), shared + '\n', {
    flag: 'wx',
  });
  writeFileSync(
    join(source, '.git', 'shallow'),
    target.sha + '\n' + target.reviewedSource + '\n',
    { flag: 'wx' }
  );
  const fd = openSync(path, 'r');
  let result;
  try {
    result = git(source, ['index-pack', '--stdin'], {
      stdio: [fd, 'pipe', 'pipe'],
    });
  } finally {
    closeSync(fd);
  }
  const id = /^pack\s+([a-f0-9]{40})$/u.exec(result)?.[1];
  assert.ok(id);
  const index = readFileSync(join(directory, 'pack', 'pack-' + id + '.idx'));
  const received = git(source, ['show-index'], { input: index })
    .split('\n')
    .map((row) => row.split(' ')[1])
    .sort();
  assert.deepEqual(received, objects(source, target, base));
  verifyTrees(source, target);
  git(source, [
    'sparse-checkout',
    'set',
    '--no-cone',
    '/apps/desktop/',
    '/apps/lumen/app/',
    '/apps/*/src/app/**/page.*',
    '/packages/worlds/',
    '/packages/utils/',
    '/packages/ui/',
    '/tools/dev_launch.py',
  ]);
  git(source, ['checkout', '--quiet', '--detach', target.sha]);
}
