const test = require('node:test');
const assert = require('node:assert/strict');
const { hookDecision, main } = require('../check-changed.js');

function fakeGit(responses) {
  return (command, args) => {
    const key = [command, ...args].join(' ');
    for (const [pattern, value] of Object.entries(responses)) {
      if (key.startsWith(pattern)) {
        if (value instanceof Error) throw value;
        return value;
      }
    }
    if (key.startsWith('git grep')) return '';
    throw new Error(`unexpected command: ${key}`);
  };
}

test('hookDecision checks by default, can be switched off and limits off-HEAD validation', () => {
  const head = 'a'.repeat(40);
  const execFile = (value) =>
    fakeGit({
      'git config': value,
      'git rev-parse HEAD': `${head}\n`,
      'git rev-parse --verify --quiet': head,
      'git status': '',
    });
  const stdin = `refs/heads/fix/x ${head} refs/heads/fix/x ${'0'.repeat(40)}\n`;
  const pushed = [stdin.trim().split(' ')];
  const unset = () => execFile(new Error('unset'));
  const reason = 'receipt /tmp/gate.log';
  for (const [env, config, expected] of [
    [{}, unset(), { run: true, full: false, types: true, pushed }],
    [{}, execFile('true\n'), { run: true, full: true, types: true, pushed }],
    [
      { CI: 'true', TUTURUUU_PRE_PUSH: '1' },
      unset(),
      { run: true, full: true, types: true, pushed },
    ],
    [
      { TUTURUUU_PRE_PUSH: '0', TUTURUUU_PRE_PUSH_REASON: reason },
      execFile('true\n'),
      { run: false, reason: `TUTURUUU_PRE_PUSH=0, reason: ${reason}` },
    ],
    [{ CI: 'true' }, unset(), { run: false, reason: 'CI runs its own checks' }],
  ])
    assert.deepEqual(hookDecision({ stdin, env, execFile: config }), expected);
  for (const env of [
    { TUTURUUU_PRE_PUSH: '0' },
    { TUTURUUU_PRE_PUSH: '0', TUTURUUU_PRE_PUSH_REASON: '  ' },
  ]) {
    const decision = hookDecision({ stdin, env, execFile: unset() });
    assert.equal(decision.failed, true);
    assert.match(decision.reason, /needs TUTURUUU_PRE_PUSH_REASON/);
  }
  assert.equal(
    hookDecision({
      stdin: `(delete) ${'0'.repeat(40)} refs/heads/fix/x ${head}\n`,
      env: { TUTURUUU_PRE_PUSH: '1' },
      execFile: execFile(new Error('unset')),
    }).reason,
    'nothing to check'
  );
  const other = (ref) =>
    hookDecision({
      stdin: `${ref} ${'b'.repeat(40)} ${ref} ${head}\n`,
      env: { TUTURUUU_PRE_PUSH: '1' },
      execFile: unset(),
    });
  assert.equal(other('refs/heads/fix/y').failed, true);
  const tag = other('refs/tags/v1');
  assert.deepEqual([tag.run, tag.committedOnly], [true, true]);
  // Only a real CI value hands the checks to CI.
  assert.equal(
    hookDecision({ stdin, env: { CI: 'false' }, execFile: unset() }).run,
    true
  );
});

test('every branch in a push must be checked out', () => {
  const head = 'a'.repeat(40);
  const zero = '0'.repeat(40);
  const decide = (...refs) =>
    hookDecision({
      stdin: refs
        .map(([sha, to]) => `refs/heads/x ${sha} refs/heads/${to} ${zero}\n`)
        .join(''),
      env: {},
      execFile: fakeGit({
        'git config': new Error('unset'),
        'git rev-parse HEAD': `${head}\n`,
        'git rev-parse --verify --quiet': head,
        'git status': '',
      }),
    });
  const hidden = decide([head, 'fix/test'], ['b'.repeat(40), 'main']);
  assert.deepEqual([hidden.run, hidden.failed], [false, true]);
  assert.match(hidden.reason, /pushed to main is not checked out/);
  const extra = decide([head, 'main'], ['b'.repeat(40), 'fix/test']);
  assert.deepEqual([extra.run, extra.failed], [false, true]);
  assert.match(extra.reason, /pushed to fix\/test is not checked out/);
  assert.equal(decide([head, 'production']).types, true);
});

test('a push without a comparison base is refused', () => {
  const head = 'a'.repeat(40);
  const logs = [];
  const code = main(['--hook'], {
    stdin: `refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n`,
    env: {},
    execFile: fakeGit({
      'git config': new Error('unset'),
      'git rev-parse HEAD': head,
      'git rev-parse --verify --quiet': head,
      'git status': '',
      'git merge-base': new Error('no common commit'),
    }),
    log: (line) => logs.push(line),
  });
  assert.equal(code, 1);
  assert.match(logs.join('\n'), /refused: no common commit with origin\/main/);
});

test('every pushed branch checks types, and a tree that cannot show the commit refuses', () => {
  const head = 'a'.repeat(40);
  const decide = (destination, { status = '', local = head, host } = {}) =>
    hookDecision({
      stdin: `refs/heads/x ${local} ${destination} ${'0'.repeat(40)}\n`,
      env: {},
      host,
      execFile: fakeGit({
        'git config': new Error('unset'),
        'git rev-parse HEAD': `${head}\n`,
        'git rev-parse --verify --quiet': head,
        'git status': status,
        'gh ': new Error('the hook must not ask GitHub'),
      }),
    });
  for (const branch of ['main', 'production', 'fix/x', 'chore/no-pull-request'])
    assert.equal(decide(`refs/heads/${branch}`).types, true, branch);
  assert.equal(decide('refs/tags/v1').types, false);

  // A tree that does not show the pushed commit cannot check it, on any branch.
  for (const tree of [{ status: ' M a.ts\0' }, { local: 'b'.repeat(40) }]) {
    for (const branch of ['main', 'fix/x'])
      assert.deepEqual(
        [
          decide(`refs/heads/${branch}`, tree).run,
          decide(`refs/heads/${branch}`, tree).failed,
        ],
        [false, true],
        branch
      );
    const hub = decide('refs/heads/main', {
      ...tree,
      host: 'use another host',
    });
    assert.deepEqual([hub.run, hub.failed], [false, false]);
    assert.match(hub.reason, /use another host/);
  }
});
