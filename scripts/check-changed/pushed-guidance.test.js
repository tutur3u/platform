const { execFileSync, spawnSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectChanges, main } = require('../check-changed.js');

test('hook checks other pushed commits even when the checked-out HEAD has no diff', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-hook-multi-tip-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'vhpx');
  git('config', 'user.email', 'contact@vohoangphuc.com');
  git('config', 'core.hooksPath', path.join(root, '.git', 'fixture-hooks'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"workspaces":[]}');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Baseline\n');
  git('add', '--', 'package.json', 'AGENTS.md');
  git('commit', '-qm', 'test: base fixture');
  const base = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  git('switch', '-qc', 'chore/other-tip');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '[broken](missing.md)\n');
  git('add', '--', 'AGENTS.md');
  git('commit', '-qm', 'test: broken fixture');
  const broken = git('rev-parse', 'HEAD');
  git('tag', '-am', 'annotated commit', 'example-commit', broken);
  git('tag', '-am', 'annotated tree', 'example-tree', tree);
  const tag = git('rev-parse', 'refs/tags/example-commit');
  const treeTag = git('rev-parse', 'refs/tags/example-tree');
  git('switch', '-q', 'main');
  const zero = '0'.repeat(40);
  const head = `refs/heads/main ${base} refs/heads/chore/new-base ${zero}`;
  const other = `refs/heads/chore/other-tip ${broken} refs/heads/chore/other-tip ${zero}`;
  const tags = [
    `refs/tags/example-commit ${tag} refs/tags/example-commit ${zero}`,
    `refs/tags/example-tree ${treeTag} refs/tags/example-tree ${zero}`,
  ];
  for (const [offered, commits] of [
    [
      [head, other, ...tags],
      [base, broken],
    ],
    [[other], [broken]],
    [tags, [broken]],
  ]) {
    const logs = [];
    const code = main(
      ['--hook', '--dry-run', '--only', 'agent-guidance-paths', '--base', base],
      {
        root,
        stdin: offered.join('\n'),
        env: { TUTURUUU_PRE_PUSH: '1' },
        execFile: (command, args, options) =>
          execFileSync(
            command,
            command === 'git' ? ['-C', root, ...args] : args,
            options
          ),
        log: (line) => logs.push(line),
      }
    );
    assert.equal(code, 0);
    const step = logs.find((line) => line.includes('agent-guidance-paths:'));
    assert.ok(step, logs.join('\n'));
    assert.deepEqual(
      [...step.matchAll(/--commit ([a-f0-9]+)/g)].map((match) => match[1]),
      commits
    );
  }
});

function brokenTipFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-hook-broken-tip-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'vhpx');
  git('config', 'user.email', 'contact@vohoangphuc.com');
  git('config', 'core.hooksPath', path.join(root, '.git', 'fixture-hooks'));
  fs.mkdirSync(path.join(root, 'scripts/check-changed'), { recursive: true });
  for (const file of [
    'check-agent-guidance-paths.js',
    'check-changed/committed-tree.js',
  ]) {
    fs.copyFileSync(
      path.join(__dirname, '..', file),
      path.join(root, 'scripts', file)
    );
  }
  fs.writeFileSync(path.join(root, 'package.json'), '{"workspaces":[]}');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '[broken](wanted.md)\n');
  git('add', '--', 'package.json', 'AGENTS.md');
  git('commit', '-qm', 'test: broken base');
  const broken = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(root, 'wanted.md'), '# Repair\n');
  git('add', '--', 'wanted.md');
  git('commit', '-qm', 'test: repair base');
  const repaired = git('rev-parse', 'HEAD');
  const push = (stdin, flags = []) => {
    const logs = [];
    try {
      const code = main(
        [
          '--hook',
          '--no-ttr',
          '--only',
          'agent-guidance-paths',
          '--base',
          broken,
          ...flags,
        ],
        {
          root,
          stdin,
          env: { PATH: process.env.PATH, TUTURUUU_PRE_PUSH: '1' },
          execFile: (command, args, options) =>
            execFileSync(
              command,
              command === 'git' ? ['-C', root, ...args] : args,
              { ...options, stdio: ['ignore', 'pipe', 'pipe'] }
            ),
          log: (line) => logs.push(line),
        }
      );
      return { code, output: logs.join('\n') };
    } catch (error) {
      return { code: 1, output: error.message };
    }
  };
  return { broken, repaired, git, push, root };
}

test('hook rejects a tag-only push that peels to a broken HEAD', (t) => {
  const { broken, git, push } = brokenTipFixture(t);
  git('switch', '-q', '--detach', broken);
  git('tag', '-am', 'annotated broken commit', 'broken');
  const tag = git('rev-parse', 'refs/tags/broken');
  const result = push(
    `refs/tags/broken ${tag} refs/tags/broken ${'0'.repeat(40)}`
  );
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /wanted\.md/);
});

test('hook rejects rewinding a repaired destination to a broken local base', (t) => {
  const { broken, repaired, push } = brokenTipFixture(t);
  const result = push(
    `refs/heads/main ${broken} refs/heads/chore/rewind ${repaired}`
  );
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /wanted\.md/);
});

test('hook rejects publishing a new branch at a broken local base', (t) => {
  const { broken, push } = brokenTipFixture(t);
  const result = push(
    `refs/heads/main ${broken} refs/heads/chore/new ${'0'.repeat(40)}`
  );
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /wanted\.md/);
});

test('hook fails closed before validating more than 16 unique commit tips', (t) => {
  const { git, push } = brokenTipFixture(t);
  const tree = git('rev-parse', 'HEAD^{tree}');
  const offers = Array.from({ length: 17 }, (_, index) => {
    const sha = git('commit-tree', tree, '-m', `test: distinct tip ${index}`);
    return `refs/heads/chore/tip-${index} ${sha} refs/heads/chore/tip-${index} ${'0'.repeat(40)}`;
  });
  const result = push(offers.join('\n'));
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /17 unique commit tips.*at most 16/);
});

const ZERO = '0'.repeat(40);

test('a tag name with a nonbreaking space still triggers a full snapshot scan', (t) => {
  const { broken, git, push } = brokenTipFixture(t);
  const ref = 'refs/tags/release\u00a0draft';
  git('tag', 'release\u00a0draft', broken);
  const result = push(`${ref} ${broken} ${ref} ${ZERO}\r\n`);
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /wanted\.md/);
});

test('rejects a three-field pre-push row', (t) => {
  const { repaired, push } = brokenTipFixture(t);
  const result = push(`HEAD ${repaired} refs/heads/chore/release`);
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /pre-push input line 1.*four fields/);
});

test('rejects a five-field pre-push row', (t) => {
  const { repaired, push } = brokenTipFixture(t);
  const result = push(
    `HEAD ${repaired} refs/heads/chore/release ${ZERO} extra`
  );
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /pre-push input line 1.*four fields/);
});

test('rejects invalid object IDs on either side of the ref update', (t) => {
  const { repaired, push } = brokenTipFixture(t);
  for (const [local, remote] of [
    ['bad', ZERO],
    [repaired, 'bad'],
  ]) {
    const result = push(`HEAD ${local} refs/heads/chore/release ${remote}`);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /pre-push input line 1.*object ID/);
  }
});

test('rejects missing nonzero local and remote objects including deletions', (t) => {
  const { repaired, push } = brokenTipFixture(t);
  const unknown = 'f'.repeat(40);
  for (const [local, remote] of [
    [unknown, ZERO],
    [repaired, unknown],
    [ZERO, unknown],
  ]) {
    const result = push(`HEAD ${local} refs/heads/chore/release ${remote}`);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /pre-push object .* not available locally/);
  }
});

test('empty pre-push input lines are a no-op', (t) => {
  const { push } = brokenTipFixture(t);
  const result = push('\r\n\n');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /nothing to check/);
});

test('skips a historical tag only when reachable from the push remote default', (t) => {
  const { broken, repaired, git, push } = brokenTipFixture(t);
  git('update-ref', 'refs/remotes/upstream/trunk', repaired);
  git(
    'symbolic-ref',
    'refs/remotes/upstream/HEAD',
    'refs/remotes/upstream/trunk'
  );
  git('update-ref', 'refs/remotes/origin/main', broken);
  const tag = `HEAD ${broken} refs/tags/history ${ZERO}`;
  git('update-ref', 'refs/remotes/origin/main', repaired);
  const defaultRemote = push(tag);
  assert.equal(defaultRemote.code, 0, defaultRemote.output);

  const skipped = push(tag, ['--hook-remote', 'upstream']);
  assert.equal(skipped.code, 0, skipped.output);
  assert.doesNotMatch(skipped.output, /wanted\.md/);

  const differentRemote = push(tag, ['--hook-remote', 'mirror']);
  assert.equal(differentRemote.code, 1, differentRemote.output);
  assert.match(differentRemote.output, /wanted\.md/);
});

test('still rejects a branch sharing its tip with a historical tag', (t) => {
  const { broken, repaired, git, push } = brokenTipFixture(t);
  git('update-ref', 'refs/remotes/origin/main', repaired);
  const tag = `HEAD ${broken} refs/tags/history ${ZERO}`;
  const branch = `HEAD ${broken} refs/heads/chore/history ${ZERO}`;
  const result = push(`${tag}\n${branch}\n`);
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /wanted\.md/);
});

test('collects a pushed tip diff larger than the default subprocess buffer', () => {
  const length = 40_000;
  const source = `
    for (let i = 0; i < ${length}; i++) {
      process.stdout.write('M\\0apps/web/src/generated/path-' + i + '.tsx\\0');
    }
  `;
  const changes = collectChanges(
    'base',
    true,
    (_command, _args, options) =>
      execFileSync(process.execPath, ['-e', source], options),
    'pushed-tip'
  );
  assert.equal(changes.length, length);
  assert.ok(changes.every(({ status }) => status === 'M'));
});

test('a diff that exceeds its buffer fails closed with an actionable error', () => {
  assert.throws(
    () =>
      collectChanges(
        'base',
        true,
        () => {
          throw Object.assign(new Error('spawnSync git ENOBUFS'), {
            code: 'ENOBUFS',
          });
        },
        'pushed-tip'
      ),
    /git diff output is too large \(ENOBUFS\).*fetch.*retry/i
  );
});

test('a missing origin main falls back to HEAD parent without printing Git stderr', (t) => {
  const { broken, root } = brokenTipFixture(t);
  const gitInputs = require.resolve('./git-inputs.js');
  const run = spawnSync(
    process.execPath,
    [
      '-e',
      `
    const { execFileSync } = require('node:child_process');
    const { resolveBase } = require(${JSON.stringify(gitInputs)});
    console.log(resolveBase(null, (command, args, options) =>
      execFileSync(command, args, { ...options, cwd: process.cwd() })));
  `,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), broken);
  assert.equal(run.stderr, '');
});
