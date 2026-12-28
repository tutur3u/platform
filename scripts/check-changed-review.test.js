const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hookDecision } = require('./check-changed/git-inputs.js');
const { main, ttrPrefix } = require('./check-changed.js');
const { planChecks } = require('./check-changed/plan.js');
const { trustedTtr } = require('./trusted-ttr.js');

test('a missing global CLI warns and selects sequential execution', () => {
  const warnings = [];
  assert.equal(
    ttrPrefix(
      true,
      () => assert.fail('must not probe PATH'),
      {},
      () => {
        throw Object.assign(new Error('global absent'), {
          code: 'TTR_GLOBAL_NOT_INSTALLED',
        });
      },
      (line) => warnings.push(line)
    ),
    null
  );
  assert.match(warnings.join('\n'), /sequentially/);
  assert.match(warnings.join('\n'), /bun add -g tuturuuu/);
});

for (const cause of [
  Object.assign(new Error('target missing'), { code: 'ENOENT' }),
  new Error('target missing', { cause: { code: 'ENOENT' } }),
]) {
  test(`unclassified ${cause.cause ? 'nested' : 'direct'} ENOENT refuses sequential fallback`, () => {
    assert.throws(
      () =>
        ttrPrefix(
          true,
          () => assert.fail('must not probe'),
          {},
          () => {
            throw cause;
          },
          () => assert.fail('must not warn as absent')
        ),
      /target missing/
    );
  });
}

test('an untrusted installed global CLI still refuses admission', () => {
  assert.throws(
    () =>
      ttrPrefix(
        true,
        () => assert.fail('must not probe'),
        {},
        () => {
          throw new Error('requires stable version >= 0.28.0');
        }
      ),
    /requires stable version/
  );
});

const head = 'a'.repeat(40);
const push = (branch, sha = head) =>
  `refs/heads/tmp/agent ${sha} refs/heads/${branch} ${'0'.repeat(40)}\n`;
function hook(stdin) {
  return hookDecision({
    stdin,
    env: { TUTURUUU_PRE_PUSH: '1' },
    execFile: (_command, args) => {
      if (args[0] === 'rev-parse') return head;
      if (args[0] === 'status') return '';
      assert.fail('Unexpected git arguments ' + args.join(' '));
    },
  });
}

test('push validation checks branch tips regardless of naming convention', () => {
  for (const branch of ['tmp/agent', 'fix/publication', 'topic']) {
    const result = hook(push(branch));
    assert.equal(result.run, true);
    assert.equal(result.types, true);
  }
  assert.equal(hook(push('one') + push('two')).run, true);
  const unseen = hook(push('one') + push('two', 'b'.repeat(40)));
  assert.equal(unseen.failed, true);
  assert.match(unseen.reason, /not checked out/);
});

test('hook ignores deleted branches and accepts tag refs', () => {
  const result = hook(push('tmp/deleted', '0'.repeat(40)) + push('topic'));
  assert.deepEqual(
    result.pushed.map((ref) => ref[2]),
    ['refs/heads/topic']
  );
  assert.equal(
    hook(`refs/tags/tmp/tag ${head} refs/tags/tmp/tag ${'0'.repeat(40)}\n`).run,
    true
  );
});

test('a deleted script still selects its surviving sibling test', () => {
  const plan = planChecks([{ status: 'D', file: 'scripts/deleted.js' }], {
    branch: 'fix/routing',
    exists: (file) => file === 'scripts/deleted.test.js',
    hasVitest: () => false,
  });
  assert.ok(
    plan.steps
      .find((step) => step.id === 'script-tests')
      ?.args.includes('scripts/deleted.test.js')
  );
});

test('a blob-pinned producer file always runs the staging contract tests', () => {
  const {
    PINNED_CONTRACT_FILES,
    MIGRATION_CONTRACT_TESTS,
  } = require('./check-changed/plan.js');
  for (const file of PINNED_CONTRACT_FILES) {
    const plan = planChecks([{ status: 'M', file }], {
      branch: 'fix/routing',
      exists: () => true,
      hasVitest: () => false,
    });
    const args =
      plan.steps.find((step) => step.id === 'script-tests')?.args ?? [];
    for (const contractTest of MIGRATION_CONTRACT_TESTS) {
      assert.ok(args.includes(contractTest), `${file} -> ${contractTest}`);
    }
  }
});

test('main without a global CLI executes the selected check sequentially', (t) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'changed-no-global-'))
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(
    path.join(root, 'scripts/probe.test.js'),
    "require('node:test')('ok', () => {});"
  );
  const logs = [];
  let ran = false;
  assert.equal(
    main(['--only', 'script-tests', '--files', 'scripts/probe.test.js'], {
      root,
      env: { HOME: root },
      resolveCli: () => trustedTtr(root, root),
      execFile: (_command, args) => {
        if (args[0] === 'merge-base') return 'base';
        if (args[0] === 'branch') return 'fix/routing';
        if (args[0] === 'grep') return '';
        throw new Error('must not invoke a workspace or PATH ttr');
      },
      log: (line) => logs.push(line),
      spawn: (command, args) => {
        assert.equal(command, 'node');
        assert.ok(args.includes('scripts/probe.test.js'));
        ran = true;
        return { status: 0 };
      },
    }),
    0
  );
  assert.equal(ran, true);
  assert.match(logs.join('\n'), /sequentially/);
});

test('a queue that does not answer leaves a commit unchecked and stops a push', () => {
  const probe = (args) => {
    const logs = [];
    const limits = [];
    const run = () =>
      main([...args, '--only', 'type-check', '--files', 'packages/ui/a.ts'], {
        env: {},
        resolveCli: () => '/trusted/global/ttr',
        selectAffected: () => ({ ok: false }),
        turbo: () => ({ command: 'turbo', args: [], env: {} }),
        spawn: () => ({
          status: 0,
          stdout: JSON.stringify({
            tasks: [
              {
                task: 'type-check',
                directory: 'packages/ui',
                command: 'tsc',
                cache: { status: 'MISS' },
              },
            ],
          }),
        }),
        execFile: (command, _args, options) => {
          if (command === 'git') return 'base';
          limits.push(options.timeout);
          throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
        },
        log: (line) => logs.push(line),
      });
    return { run, logs, limits };
  };
  const commit = probe(['--commit-hook']);
  assert.equal(commit.run(), 0);
  assert.match(commit.logs.join('\n'), /INCOMPLETE, not a pass.*queue did not/);
  assert.ok(commit.limits[0] <= 5_000);
  const direct = probe([]);
  assert.throws(direct.run, /refusing unadmitted validation/);
  assert.ok(direct.limits[0] > 0);
});
