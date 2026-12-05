const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { checkMessages, hasCoauthoredBy } = require('./commit-trailer-check');
const { COMMIT_TYPES } = require('./commit-types');

const DCO = 'Signed-off-by: vhpx <contact@vohoangphuc.com>';
const script = path.join(__dirname, 'commit-trailer-check.js');

test('a Co-authored-by trailer is rejected', () => {
  const message = `ci: add a check\n\n${DCO}\nCo-authored-by: Cursor <cursoragent@cursor.com>\n`;
  assert.equal(hasCoauthoredBy(message), true);
  assert.equal(checkMessages([message]).status, 1);
});

test('a DCO-only commit passes', () => {
  const message = `ci: add a check\n\nThe trailer policy stays in CI.\n\n${DCO}\n`;
  assert.equal(hasCoauthoredBy(message), false);
  assert.equal(checkMessages([message]).status, 0);
});

test('a prose mention is not a trailer and an empty batch fails closed', () => {
  const message = `ci: describe Co-authored-by policy\n\nThe body names Co-authored-by: someone without a trailer block.\n\n${DCO}\n`;
  assert.equal(hasCoauthoredBy(message), false);
  assert.equal(checkMessages([]).status, 1);
});

test('the CLI rejects one bad commit among passing ones', () => {
  const good = `ci: keep the DCO\n\n${DCO}\n`;
  const bad = `ci: add a partner\n\nCo-Authored-By: Other <other@example.com>\n`;
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    input: `${good}\0${bad}`,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PR commit 2/);
  assert.doesNotMatch(result.stderr, /other@example.com/);
});

test('rejects an ordinary subject in a batch of conventional commits', () => {
  const good = ['fix(api)!: validate empty input', 'test: cover the behavior'];
  const result = checkMessages([good[0], 'Update files', good[1]]);
  assert.equal(result.status, 1);
  assert.match(result.error, /PR commit 2.*Conventional Commit/);
  assert.doesNotMatch(result.error, /Update files/);
});

test('allows a local autosquash message while requiring the final commit subject in CI', () => {
  const message = 'fixup! fix(api): validate empty input\n';
  const local = spawnSync(process.execPath, [script, '--local'], {
    encoding: 'utf8',
    input: message,
  });
  assert.equal(local.status, 0, local.stderr);
  assert.equal(checkMessages([message]).status, 1);
});

test('accepts the newline GH adds after each NUL-framed commit', () => {
  const run = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    input: 'fix(api): validate input\0\nchore: report coverage\0\n',
  });
  assert.equal(run.status, 0, run.stderr);
});

test('accepts the supported Conventional Commit types with scopes and breaking markers', () => {
  for (const type of [
    'build',
    'chore',
    'ci',
    'docs',
    'feat',
    'fix',
    'perf',
    'refactor',
    'revert',
    'style',
    'test',
  ]) {
    for (const subject of [
      type + ': describe the change',
      type + '(api)!: describe the change',
    ]) {
      assert.equal(checkMessages([subject]).status, 0, subject);
    }
  }
  assert.equal(
    checkMessages(['chore(production): release 1.2.3 (#42)']).status,
    0
  );
});

test('rejects a malformed subject separator or empty description', () => {
  for (const subject of [
    'fix:missing separator',
    'fix:\twrong separator',
    'fix:  extra separator',
    'fix : wrong separator',
    'fix(scope)!:   ',
    'fix(scope)!!: wrong marker',
  ]) {
    assert.equal(checkMessages([subject]).status, 1, subject);
  }
});

test('rejects blank scopes', () => {
  for (const subject of [
    'feat(): add a feature',
    'fix( ): fix the bug',
    'fix(\t): fix the bug',
  ]) {
    assert.equal(checkMessages([subject]).status, 1, subject);
  }
});

test('rejects unsupported commit types', () => {
  for (const subject of [
    'wip: work in progress',
    'feature(api): describe a change',
    'fix-all: repair checks',
  ]) {
    assert.equal(checkMessages([subject]).status, 1, subject);
  }
});

test('accepts Git-generated merge subjects in the hook and CI', () => {
  for (const subject of [
    "Merge remote-tracking branch 'origin/release-please--branches--production'",
    "Merge branch 'main' into topic",
    "Merge branches 'topic-a' and 'topic-b'",
    "Merge tag 'v1.2.3'",
    "Merge commit '0123456'",
    "Merge branch 'main' of https://github.com/tutur3u/platform",
    'Merge pull request #42 from tutur3u/feat/example',
  ]) {
    for (const local of [true, false])
      assert.equal(checkMessages([subject], { local }).status, 0, subject);
  }
  assert.equal(checkMessages(['Merge arbitrary words']).status, 1);
  assert.equal(checkMessages(['Merge pull request #42 from']).status, 1);
});

test('accepts Git-generated revert and reapply subjects in the hook and CI', () => {
  for (const subject of [
    'Revert "feat(api): add a route"',
    'Reapply "feat(api): add a route"',
  ]) {
    for (const local of [true, false])
      assert.equal(checkMessages([subject], { local }).status, 0, subject);
  }
  assert.equal(checkMessages(['Revert " "']).status, 1);
  assert.equal(checkMessages(['Revert unquoted words']).status, 1);
  assert.equal(checkMessages(['Reapply "ok" and more']).status, 1);
});

test('the documented commit types match the subject allowlist', () => {
  const docs = readFileSync(
    path.join(
      __dirname,
      '../../apps/docs/build/development-tools/git-conventions.mdx'
    ),
    'utf8'
  );
  const table = docs.split('\n### Types\n')[1]?.split('\n### ')[0] ?? '';
  const types = Array.from(
    table.matchAll(/^\| `([^`]+)` +\|/gmu),
    (row) => row[1]
  );
  assert.deepEqual(types.sort(), [...COMMIT_TYPES].sort());

  for (const type of COMMIT_TYPES)
    assert.equal(checkMessages([`${type}: keep this type`]).status, 0, type);
});

function createCommitFixture(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'commit-msg-verbose-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = { ...process.env };
  const localKeys = spawnSync('git', ['rev-parse', '--local-env-vars'], {
    encoding: 'utf8',
  });
  assert.ifError(localKeys.error);
  assert.equal(localKeys.status, 0, localKeys.stderr);
  for (const key of localKeys.stdout.trim().split('\n')) delete env[key];

  const git = (...args) =>
    spawnSync('git', ['-C', directory, ...args], {
      encoding: 'utf8',
      env: {
        ...env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_EDITOR: 'true',
      },
    });
  const checkedGit = (...args) => {
    const result = git(...args);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  checkedGit('init', '-q');
  checkedGit('config', 'user.name', 'Fixture');
  checkedGit('config', 'user.email', 'fixture@example.invalid');
  checkedGit('config', 'core.commentChar', '#');
  checkedGit('config', 'core.hooksPath', '.githooks');

  const checkout = path.resolve(__dirname, '../..');
  for (const file of [
    '.githooks/commit-msg',
    'scripts/ci/commit-trailer-check.js',
    'scripts/ci/commit-types.js',
  ]) {
    const target = path.join(directory, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(checkout, file), target);
  }

  const tracked = path.join(directory, 'tracked.txt');
  writeFileSync(tracked, 'Co-authored-by: Fixture <fixture@example.invalid>\n');
  checkedGit('add', '--', 'tracked.txt');
  checkedGit('commit', '--verbose', '--edit', '-m', 'test: record fixture');

  writeFileSync(tracked, 'updated fixture\n');
  checkedGit('add', '--', 'tracked.txt');
  return { directory, git, checkedGit };
}

const SCISSORS = '# ------------------------ >8 ------------------------';
const CONTRIBUTOR_TRAILER =
  'Co-authored-by: Contributor <contributor@example.invalid>';

function assertRejectedTrailer({ git, checkedGit }, ...args) {
  const before = checkedGit('rev-parse', 'HEAD');
  const rejected = git('commit', ...args);
  assert.ifError(rejected.error);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(
    rejected.stderr,
    /Co-authored-by trailer is not allowed on Commit message/i
  );
  assert.equal(checkedGit('rev-parse', 'HEAD'), before);
}

for (const [name, config] of [
  ['default comment character', null],
  ['custom comment character', ['core.commentChar', ';']],
  ['custom comment string', ['core.commentString', '//']],
]) {
  test('a verbose commit rejects a trailer with the ' + name, (t) => {
    const fixture = createCommitFixture(t);
    if (config) fixture.checkedGit('config', ...config);
    assertRejectedTrailer(
      fixture,
      '--verbose',
      '--edit',
      '-m',
      'test: reject a verbose trailer',
      '-m',
      CONTRIBUTOR_TRAILER
    );
  });
}

test('a -m commit rejects a trailer after a literal scissors line', (t) => {
  const fixture = createCommitFixture(t);
  assertRejectedTrailer(
    fixture,
    '-m',
    'test: reject a trailer below a literal marker',
    '-m',
    SCISSORS,
    '-m',
    CONTRIBUTOR_TRAILER
  );
});

for (const [name, args] of [
  ['-F', ['-F']],
  ['-e -F', ['-e', '-F']],
]) {
  test(
    'a ' + name + ' commit rejects a trailer after a literal scissors line',
    (t) => {
      const fixture = createCommitFixture(t);
      const message = path.join(fixture.directory, 'message.txt');
      writeFileSync(
        message,
        'test: read a message file\n\n' +
          SCISSORS +
          '\n\n' +
          CONTRIBUTOR_TRAILER +
          '\n'
      );
      assertRejectedTrailer(fixture, ...args, message);
    }
  );
}

test('a message file with invalid UTF-8 still rejects a trailer', (t) => {
  const fixture = createCommitFixture(t);
  const message = path.join(fixture.directory, 'message.txt');
  writeFileSync(
    message,
    Buffer.concat([
      Buffer.from('test: read a message file\n\n'),
      Buffer.from([0xff, 0xfe]),
      Buffer.from('\n\n' + CONTRIBUTOR_TRAILER + '\n'),
    ])
  );
  assertRejectedTrailer(fixture, '-F', message);
});
