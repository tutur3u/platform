// How `main` connects planning, limits and the type-check runner. Each case
// fails if one wire is cut, which the module-level tests cannot see.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { main } = require('../check-changed.js');

const HEAD = 'a'.repeat(40);
const CHANGED = 'packages/lib/src/a.ts';

// `lib` is changed; `user` depends on it; `reader` compiles its source
// without depending on it.
function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-changed-wiring-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(
      path.join(root, file),
      typeof value === 'string' ? value : JSON.stringify(value)
    );
  };
  write('packages/lib/package.json', {
    name: '@t/lib',
    scripts: { build: 'tsc', 'type-check': 'tsc', test: 'vitest run' },
  });
  write('packages/lib/vitest.config.ts', 'export default {};\n');
  write(CHANGED, 'export const a = 1;\n');
  write('apps/user/package.json', {
    name: '@t/user',
    dependencies: { '@t/lib': 'workspace:*' },
    scripts: { 'type-check': 'tsc' },
  });
  write('apps/user/src/b.ts', 'export const b = 1;\n');
  write('apps/reader/package.json', {
    name: '@t/reader',
    scripts: { 'type-check': 'tsc' },
  });
  write(
    'apps/reader/src/x.ts',
    "export * from '../../../packages/lib/src/a';\n"
  );
  return root;
}

function run(t, args, { untracked = {}, status, ...extra } = {}) {
  const root = repository(t);
  const seen = { selectAffected: 0, lsFiles: [], logs: [] };
  const answers = {
    'git merge-base': 'b'.repeat(40),
    'git branch --show-current': 'ci/wiring',
    'git config': '',
    'git rev-parse HEAD': HEAD,
    'git rev-parse --verify --quiet': HEAD,
    'git status': '',
    'git grep': "apps/reader/src/x.ts:'../../../packages/lib/src/a\n",
  };
  const execFile = (command, commandArgs) => {
    if (command === '/fake/ttr') return JSON.stringify(status);
    if (commandArgs[0] === 'ls-files') {
      const paths = commandArgs.slice(commandArgs.indexOf('--') + 1);
      seen.lsFiles.push(paths);
      return paths
        .flatMap((entry) => untracked[entry] ?? [])
        .map((file) => `${file}\0`)
        .join('');
    }
    const key = [command, ...commandArgs].join(' ');
    for (const [prefix, value] of Object.entries(answers))
      if (key.startsWith(prefix)) return value;
    throw new Error(`unexpected command: ${key}`);
  };
  const code = main(args, {
    root,
    env: {},
    hostname: 'studio',
    stdin: `refs/heads/x ${HEAD} refs/heads/fix/wiring ${'0'.repeat(40)}\n`,
    execFile,
    log: (line) => seen.logs.push(line),
    guidanceAffected: () => false,
    selectAffected: () => {
      seen.selectAffected++;
      return {
        ok: true,
        workspaces: ['packages/lib', 'apps/user'],
        tasks: [],
      };
    },
    resolveCli: () => '/fake/ttr',
    runChecks: (steps, context) => {
      seen.steps = steps;
      seen.context = context;
      return [];
    },
    ...extra,
  });
  const typeChecked = (seen.steps ?? [])
    .filter((step) => step.typeCheck)
    .map((step) => step.typeCheck.workspace)
    .sort();
  return { code, ...seen, typeChecked };
}

const files = ['--files', CHANGED];

test('a direct run checks dependents and readers, and passes the changed sources on', (t) => {
  const direct = run(t, ['--no-ttr', ...files]);
  assert.equal(direct.code, 0, direct.logs.join('\n'));
  assert.equal(direct.selectAffected, 1);
  assert.deepEqual(direct.typeChecked, [
    'apps/reader',
    'apps/user',
    'packages/lib',
  ]);
  assert.deepEqual(direct.context.sources.changed, [CHANGED]);
  assert.ok(direct.context.sources.affected([CHANGED]).has('apps/reader'));
  assert.ok(
    direct.steps.some((step) => !/^(?:oxfmt|oxlint|type-check)/.test(step.id)),
    'the plan holds more than formatting, lint and types'
  );
  assert.equal(direct.context.deadline, undefined);
  assert.equal(direct.context.typeCheck.host, null);
});

test('a commit checks formatting, lint and the changed package only, under a deadline', (t) => {
  const before = Date.now();
  const commit = run(t, ['--commit-hook', '--no-ttr', ...files]);
  assert.equal(commit.code, 0, commit.logs.join('\n'));
  assert.equal(commit.selectAffected, 0);
  assert.deepEqual(commit.typeChecked, ['packages/lib']);
  for (const step of commit.steps)
    assert.match(step.id, /^(?:oxfmt|oxlint|type-check)(?::|$)/);
  assert.ok(commit.context.deadline >= before);
  assert.equal(commit.context.typeCheck.warmOnly, true);
});

test('a commit on a busy queue skips types instead of waiting', (t) => {
  const busy = run(t, ['--commit-hook', ...files], {
    status: {
      installed: false,
      enabled: true,
      occupied: [1, 2],
      effectiveLanes: 2,
      waiting: [],
    },
  });
  assert.equal(busy.context.typeCheck.host, 'every validation slot is busy');
});

test('a host that runs no heavy checks is named before any type-check starts', (t) => {
  const m4 = run(t, ['--no-ttr', ...files], { hostname: 'Mac-Mini-M4.local' });
  assert.match(m4.context.typeCheck.host, /runs no heavy checks/);
});

test('a push to a branch without a pull request checks types and shadcn-lint', (t) => {
  const push = run(t, ['--hook', '--no-ttr', ...files]);
  assert.equal(push.code, 0, push.logs.join('\n'));
  assert.ok(push.typeChecked.includes('packages/lib'));
  assert.ok(push.steps.some((step) => step.id === 'shadcn-lint'));
  assert.doesNotMatch(push.logs.join('\n'), /types NOT CHECKED/);
});

test('a push refuses untracked files in a dependency its builds compile', (t) => {
  const push = run(t, ['--hook', '--no-ttr', '--files', 'apps/user/src/b.ts'], {
    selectAffected: () => ({ ok: true, workspaces: ['apps/user'], tasks: [] }),
    untracked: { 'packages/lib': ['packages/lib/src/new.ts'] },
  });
  assert.equal(push.code, 1);
  assert.ok(push.lsFiles.some((paths) => paths.includes('packages/lib')));
  assert.match(push.logs.join('\n'), /refused: untracked files.*new\.ts/);
});

test('commit and push hooks check docs-inventory when inventory inputs change and guard untracked outputs', (t) => {
  for (const input of [
    'packages/lib/package.json',
    'apps/user/src/app/api/v1/chat/unread/route.ts',
  ]) {
    for (const flag of ['--commit-hook', '--hook']) {
      const result = run(t, [flag, '--no-ttr', '--files', input]);
      assert.equal(result.code, 0, result.logs.join('\n'));
      const step = result.steps.find((entry) => entry.id === 'docs-inventory');
      assert.ok(step, `${flag} missed docs-inventory for ${input}`);
      assert.match(step.fixHint, /node scripts\/generate-docs-inventory\.js/);
    }
  }
  const unrelatedPush = run(t, ['--hook', '--no-ttr', ...files]);
  assert.equal(
    unrelatedPush.steps.some((entry) => entry.id === 'docs-inventory'),
    false
  );
  const forgottenGenerated = run(
    t,
    ['--hook', '--no-ttr', '--files', 'packages/lib/package.json'],
    {
      untracked: {
        'apps/docs/reference/repository': [
          'apps/docs/reference/repository/routes/new.mdx',
        ],
      },
    }
  );
  assert.equal(forgottenGenerated.code, 1);
  assert.ok(
    forgottenGenerated.lsFiles.some((paths) =>
      paths.includes('apps/docs/reference/repository')
    )
  );
  assert.match(
    forgottenGenerated.logs.join('\n'),
    /refused: untracked files.*routes\/new\.mdx/
  );
});

test('overlapping checks give a promised exit code and hide the setting from the checks', async (t) => {
  const start = (value) => {
    let context;
    const { code } = run(t, ['--no-ttr', ...files], {
      env: value ? { CHECK_CHANGED_CONCURRENCY: value } : {},
      runChecks: (steps, seen) => {
        context = seen;
        const results = [{ step: steps[0], status: 'fail' }];
        return seen.concurrency > 1 ? Promise.resolve(results) : results;
      },
    });
    return { code, context };
  };
  const plain = start();
  assert.equal(plain.code, 1);
  assert.equal(plain.context.concurrency, 1);
  const together = start('3');
  assert.ok(together.code instanceof Promise);
  assert.equal(await together.code, 1);
  assert.equal(together.context.concurrency, 3);
  assert.ok(!('CHECK_CHANGED_CONCURRENCY' in together.context.env));
});
