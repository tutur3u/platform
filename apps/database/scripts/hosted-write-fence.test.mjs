import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { allowedSupabaseArgs } from './hosted-write-fence.js';
import { main } from './run-supabase.js';

const WORKFLOW =
  'tutur3u/platform/.github/workflows/supabase-production.yaml@refs/heads/production';

const isRefused = (args) => allowedSupabaseArgs(args) === null;

function capture() {
  let text = '';
  return {
    write: (chunk) => {
      text += chunk;
      return true;
    },
    text: () => text,
  };
}

test('a bare push is held unless it explicitly targets local', () => {
  for (const [flags, expected] of [
    [[], true],
    [['--local'], false],
    [['--local=true'], false],
    [['--local=false'], true],
    [['--local', '--remote'], true],
  ]) {
    assert.equal(isRefused(['db', 'push', ...flags]), expected);
  }
});

test('all CLI migration group spellings fence hosted writes', () => {
  // Pinned CLI 3.3.0 help accepts both spellings and normalizes them to migration.
  for (const spelling of ['migration', 'migrations']) {
    for (const command of ['up', 'repair', 'down', 'squash']) {
      for (const flags of [
        ['--remote'],
        ['--remote', 'fixture'],
        ['--remote=fixture'],
        ['--linked'],
        ['--db-url=fixture'],
        ['--project-ref', 'fixture'],
      ]) {
        const args = [spelling, command, ...flags];
        assert.equal(isRefused(args), true, args.join(' '));
      }
    }
    assert.equal(isRefused([spelling, 'up']), false);
    assert.equal(isRefused([spelling, 'list', '--remote']), false);
  }
});

test('hosted selectors fence reset, SQL, and new or unclassified commands', () => {
  for (const args of [
    ['db', 'reset', '--remote'],
    ['db', 'query', '--remote', 'fixture-SQL'],
    ['db', 'pull', '--remote'],
    ['db', '--debug', 'reset', '--linked'],
    ['db', '--workdir', 'push', 'query', '--db-url', 'fixture', 'diff'],
    ['future-command', '--project-ref=fixture'],
    ['future-command', '--workdir', '--remote'],
  ]) {
    assert.equal(isRefused(args), true, args.join(' '));
  }
});

test('allows known read-only commands and local flows', () => {
  for (const args of [
    ['status', '--remote'],
    ['db', 'diff', '-f', 'local-output', '--remote'],
    ['db', 'dump', '--db-url=fixture'],
    ['db', 'lint', '--linked'],
    ['db', 'advisors', '--project-ref=fixture'],
    ['db', 'pull', '--declarative', '--remote'],
    ['migrations', 'fetch', '--remote'],
    ['gen', 'types', 'typescript', '--remote', '--schema', 'public,private'],
    ['db', 'reset'],
    ['migration', 'up'],
    ['db', '--debug', 'push', '--local'],
  ]) {
    assert.equal(isRefused(args), false, args.join(' '));
  }
});

test('unlisted and explicitly fenced commands never reach the CLI runner', async () => {
  const inputs = [
    ['future-group', 'future-write'],
    ['future-group', 'future-write', '--local'],
    ['db', 'pull'],
    ['migration', 'repair', '20260101000000', '--status', 'applied'],
    ['migrations', 'repair'],
    ['storage', 'cp', 'local.txt', 'ss:///avatars/local.txt'],
    ['storage', 'mv', 'ss:///avatars/old.txt', 'ss:///avatars/new.txt'],
    ['storage', 'rm', 'ss:///avatars/old.txt'],
    ['storage', 'rm', '--local', '--remote', 'ss:///avatars/old.txt'],
    ['db', 'reset', '--wizard'],
    ['db', 'push', '--', '--local'],
  ];
  for (const args of inputs) {
    const calls = [];
    const code = await main(args, {
      env: { SUPABASE_CLI_BINARY_OVERRIDE: process.execPath },
      stderr: capture(),
      runner: async (_binary, argv) => {
        calls.push(argv);
        return { code: 0 };
      },
    });
    assert.equal(code, 1, args.join(' '));
    assert.deepEqual(calls, [], args.join(' '));
  }
});

test('rejects a hosted database test and malformed read-only argv', () => {
  for (const selector of [
    '--remote',
    '--linked',
    '--project-ref',
    '--db-url',
  ]) {
    assert.equal(isRefused(['test', 'db', selector]), true, selector);
  }
  for (const args of [
    ['db', 'push', '--local', '--REMOTE'],
    ['db', 'pull', '--remote', '--Declarative'],
    ['db', 'dump', 'reset', '--remote'],
    ['migration', 'list', 'repair', '--remote'],
    ['storage', 'ls', 'rm', 'ss:///avatars', '--remote'],
    ['db', 'pull', 'unexpected', '--declarative', '--remote'],
  ]) {
    assert.equal(isRefused(args), true, args.join(' '));
  }
  assert.equal(
    isRefused(['storage', 'ls', 'ss:///avatars', '--remote']),
    false
  );
});

test('the allowlist preserves the shipped local and read-only command forms', async () => {
  const inputs = [
    ['start'],
    ['start', '-x', 'edge-runtime'],
    ['services', '-o', 'json'],
    ['migration', 'new', 'fixture'],
    ['test', 'db', 'supabase/tests/fixture.sql'],
    ['start', '--project-id', 'fixture'],
    ['stop'],
    ['status'],
    ['db', 'reset'],
    ['migration', 'up'],
    ['db', 'diff', '-f', 'snapshot'],
    ['gen', 'types', 'typescript', '--remote'],
    ['link', '--project-ref', 'abcdefghijklmnopqrst'],
    ['--version'],
    ['--help'],
    ['db', 'pull', '--declarative', '--remote'],
    ['db', 'pull', '--local'],
    ['migration', 'repair', '--local', '20260101000000'],
    ['storage', 'cp', '--local', 'file.txt', 'ss:///avatars/file.txt'],
  ];
  const calls = [];
  for (const args of inputs) {
    const code = await main(args, {
      env: { SUPABASE_CLI_BINARY_OVERRIDE: process.execPath },
      stderr: capture(),
      runner: async (_binary, argv) => {
        calls.push(argv);
        return { code: 0 };
      },
    });
    assert.equal(code, 0, args.join(' '));
  }
  assert.deepEqual(
    calls,
    inputs.map((args) => args.filter((arg) => arg !== '--local'))
  );
});

test('recognizes commands with interleaved flags and values', () => {
  assert.equal(isRefused(['db', '--debug', 'push', '--remote']), true);
  assert.equal(
    isRefused(['--workdir', 'db', 'migration', '--debug', 'up', '--remote']),
    true
  );
});

test('hosted writes are refused regardless of terminal and workflow markers', async () => {
  for (const env of [
    {},
    { GITHUB_ACTIONS: 'true' },
    { GITHUB_WORKFLOW_REF: WORKFLOW },
    { GITHUB_ACTIONS: 'false', GITHUB_WORKFLOW_REF: WORKFLOW },
    {
      GITHUB_ACTIONS: 'true',
      GITHUB_WORKFLOW_REF: WORKFLOW.replace('production', 'staging'),
    },
    { GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW_REF: WORKFLOW + '-extra' },
  ]) {
    const stderr = capture();
    const calls = [];
    const code = await main(['db', 'push', '--db-url=fixture-private'], {
      env,
      stderr,
      runner: async (...args) => {
        calls.push(args);
        return { code: 0 };
      },
    });
    assert.equal(code, 1);
    assert.deepEqual(calls, []);
    assert.match(stderr.text(), /gated production migration workflow/i);
    assert.doesNotMatch(stderr.text(), /fixture-private/);
  }
});

test('forged workflow markers cannot authorize a hosted push', async () => {
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_WORKFLOW_REF: WORKFLOW,
    SUPABASE_CLI_BINARY_OVERRIDE: process.execPath,
  };
  const calls = [];
  const runner = async (_binary, argv) => {
    calls.push(argv);
    return { code: 0 };
  };
  for (const args of [
    ['db', 'push', '--remote'],
    ['--link-and-push'],
    ['db', 'reset', '--remote'],
    ['db', 'query', '--remote', 'fixture'],
  ]) {
    const stderr = capture();
    assert.equal(await main(args, { env, runner, stderr }), 1, args.join(' '));
    assert.match(
      stderr.text(),
      /repository wrapper permits only listed commands/
    );
  }
  assert.deepEqual(calls, []);
});

test('refuses linked management writes without explicit hosted flags', async () => {
  const inputs = [
    ['config', 'push'],
    ['secrets', 'set', 'FIXTURE=value'],
    ['secrets', 'unset', 'FIXTURE'],
    ['functions', 'deploy', 'fixture'],
    ['functions', 'delete', 'fixture'],
    ['projects', 'create', 'fixture'],
    ['projects', 'delete', 'fixture'],
    ['branches', 'create', 'fixture'],
    ['branches', 'delete', 'fixture'],
    ['branches', '--debug', 'update', 'fixture'],
  ];
  const calls = [];
  for (const args of inputs) {
    const code = await main(args, {
      env: { SUPABASE_CLI_BINARY_OVERRIDE: process.execPath },
      runner: async (_binary, argv) => {
        calls.push(argv);
        return { code: 0 };
      },
      stderr: capture(),
    });
    assert.equal(code, 1, args.join(' '));
  }
  assert.deepEqual(calls, []);
  assert.equal(isRefused(['functions', 'serve']), false);
  assert.equal(isRefused(['projects', 'list']), false);
});

test('a refused sb:linkpush starts neither the linker nor the push', async () => {
  const packageJson = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  );
  assert.equal(
    packageJson.scripts['sb:linkpush'],
    'node scripts/run-supabase.js --link-and-push'
  );
  const args = packageJson.scripts['sb:linkpush'].split(' ').slice(2);
  const calls = [];
  const stderr = capture();
  assert.equal(
    await main(args, {
      env: { SUPABASE_CLI_BINARY_OVERRIDE: process.execPath },
      runner: async (_binary, argv) => {
        calls.push(argv);
        return { code: 0 };
      },
      stderr,
    }),
    1
  );
  assert.deepEqual(calls, []);
  assert.match(stderr.text(), /gated production migration workflow/i);
});

test('local reset, local migrations and remote read-only operations still reach the runner', async () => {
  const calls = [];
  const inputs = [
    ['db', 'reset'],
    ['migration', 'up'],
    ['db', 'push', '--local'],
    ['migration', 'list', '--remote'],
  ];
  for (const argv of inputs) {
    assert.equal(
      await main(argv, {
        env: { SUPABASE_CLI_BINARY_OVERRIDE: process.execPath },
        runner: async (_binary, args) => {
          calls.push(args);
          return { code: 0 };
        },
      }),
      0
    );
  }
  assert.deepEqual(calls, [
    ['db', 'reset'],
    ['migration', 'up'],
    ['db', 'push'],
    ['migration', 'list', '--remote'],
  ]);
});

test(
  'an actual script parent and TTY confer no hosted permission',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const moduleUrl = new URL('./run-supabase.js', import.meta.url).href;
    const body =
      'import {main} from ' +
      JSON.stringify(moduleUrl) +
      ';' +
      'console.log("tty=" + process.stdin.isTTY);' +
      'const code = await main(["db","push","--remote"], {env:{}, runner:async()=>{throw Error("ran");}});' +
      'console.log("wrapper=" + code);';
    const fixture = mkdtempSync(path.join(os.tmpdir(), 'hosted-pty-'));
    t.after(() => rmSync(fixture, { recursive: true, force: true }));
    const fd = openSync(path.join(fixture, 'output.log'), 'wx+', 0o600);
    try {
      const child = spawnSync(
        '/usr/bin/script',
        [
          '-q',
          '/dev/null',
          process.execPath,
          '--input-type=module',
          '-e',
          body,
        ],
        {
          stdio: ['ignore', fd, fd],
          timeout: 10_000,
          env: { PATH: '/usr/bin:/bin' },
        }
      );
      if (child.error?.code === 'ENOENT') {
        t.skip('/usr/bin/script is unavailable');
        return;
      }
      assert.ifError(child.error);
      const buffer = Buffer.alloc(fstatSync(fd).size);
      // The child shares the descriptor's write offset. Read from byte zero.
      const bytesRead = readSync(fd, buffer, 0, buffer.length, 0);
      assert.equal(bytesRead, buffer.length);
      const output = buffer.toString('utf8');
      assert.equal(child.status, 0, output);
      assert.match(output, /tty=true/);
      assert.match(output, /wrapper=1/);
      assert.match(output, /gated production migration workflow/);
    } finally {
      closeSync(fd);
    }
  }
);

test('database guidance names the workflow and credential boundary', () => {
  const skill = readFileSync(
    new URL(
      '../../../plugins/tuturuuu/skills/tuturuuu-database/SKILL.md',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(
    skill,
    /gated production workflow and its protected credentials/
  );
  assert.match(
    skill.replace(/\s+/g, ' '),
    /direct Supabase binaries.*npx supabase.*bunx supabase/i
  );
  assert.match(
    skill.replace(/\s+/g, ' '),
    /agents must never hold hosted database credentials/i
  );
});
