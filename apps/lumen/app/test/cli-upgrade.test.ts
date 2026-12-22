import { expect, test } from 'bun:test';
import { type Instance, type InstanceRunner, findInstance, stopInstance } from '../src/cli-instance';
import { type UpgradeRunner, upgradeCommand } from '../src/cli-upgrade';

const old = 'a'.repeat(40);
const latest = 'b'.repeat(40);
const install = 'bun install --frozen-lockfile --ignore-scripts --production';
const server: Instance = { pid: 12345, port: 4800, open: false, startedAt: '2026-12-11T10:30:00.000Z' };

function fixture(options: {
  branch?: string;
  status?: string;
  counts?: string;
  migrationFails?: boolean;
  opensBrowser?: boolean;
  instance?: 'verified' | 'stale' | 'foreign' | 'reused';
} = {}) {
  const calls: string[] = [];
  const output: string[] = [];
  let head = old;
  let pid = options.instance ? { ...server, open: options.opensBrowser ?? server.open } : null;
  let live = options.instance !== 'stale';
  const processes: InstanceRunner = {
    read: () => pid,
    remove: () => { calls.push('remove pid'); pid = null; },
    alive: () => live,
    startedAt: () => options.instance === 'reused' ? '2026-12-11T10:31:00.000Z' : server.startedAt,
    matches: () => options.instance === 'verified',
    signal: (id) => { calls.push(`SIGTERM ${id}`); live = false; },
    now: () => 0,
    sleep: async () => {},
  };
  const workingFolder = '/test/home';
  const project = '/test/lumen';
  const backup = `${workingFolder}/backups/lumen-2026-12-11T10:30:00.000Z.db`;
  const runner: UpgradeRunner = {
    run(tool, args) {
      calls.push([tool, ...args].join(' '));
      const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' });
      if (tool === 'bun') {
        if (args[1] === 'setup' && options.migrationFails) {
          return { exitCode: 1, stdout: '', stderr: 'Test migration failed' };
        }
        return ok();
      }
      switch (args[0]) {
        case 'branch': return ok(options.branch ?? 'main');
        case 'status': return ok(options.status);
        case 'rev-parse': return ok(args[2] === 'HEAD' ? head : latest);
        case 'rev-list': return ok(options.counts ?? '0\t2');
        case 'log': return ok('Add migration\nAdd new field');
        case 'merge': head = latest; return ok();
        case 'reset': head = old; return ok();
        case 'fetch': return ok();
        default: throw new Error('Unexpected Git command');
      }
    },
    lock: async (_scope, action) => action(),
    findInstance: () => findInstance(workingFolder, project, processes),
    stop: (instance) => stopInstance(workingFolder, project, instance, processes),
    restart: async ({ port, open }) => { calls.push(`restart ${port} open=${open}`); },
    backup: () => { calls.push('backup'); return backup; },
    prune: () => { calls.push('prune backups'); },
    restore: (path) => { calls.push(`restore ${path}`); },
    log: (message) => { calls.push(`log ${message}`); output.push(message); },
  };
  return { calls, output, runner, backup };
}

for (const [status, label] of [[' M src/cli.ts', 'modified'], ['?? notes.txt', 'untracked']]) {
  test(`upgrade refuses a ${label} file before fetching`, async () => {
    const { calls, runner } = fixture({ status });
    await expect(upgradeCommand([], runner)).rejects.toThrow('upgrade_dirty');
    expect(calls.some((call) => call.startsWith('git fetch'))).toBe(false);
  });
}

for (const branch of ['feature', '']) {
  test(`upgrade refuses ${branch || 'detached HEAD'} before fetching`, async () => {
    const { calls, runner } = fixture({ branch });
    await expect(upgradeCommand([], runner)).rejects.toThrow('upgrade_branch');
    expect(calls).toEqual(['git branch --show-current']);
  });
}

test('an up-to-date checkout skips install, backup, and migration', async () => {
  const { calls, output, runner } = fixture({ counts: '0\t0' });
  await upgradeCommand([], runner);
  expect(calls).toContain('git fetch origin main');
  expect(calls.some((call) => call.startsWith('git merge') || call.startsWith('bun ') || call === 'backup')).toBe(false);
  expect(output).toEqual(['Up to date']);
});

test('a divergent checkout stops before merge or rollback', async () => {
  const { calls, runner } = fixture({ counts: '1\t2' });
  await expect(upgradeCommand([], runner)).rejects.toThrow('cannot fast-forward');
  expect(calls.some((call) => /^git (merge|reset)/.test(call))).toBe(false);
});

test('a behind checkout prints commits before fast-forwarding and backs up before migrating', async () => {
  const { calls, runner } = fixture();
  await upgradeCommand([], runner);
  const merge = calls.indexOf(`git merge --ff-only --no-overwrite-ignore ${latest}`);
  expect(calls.indexOf('log   Add migration')).toBeLessThan(merge);
  expect(calls.indexOf('log   Add new field')).toBeLessThan(merge);
  expect(calls.slice(merge, calls.indexOf('bun src/cli.ts setup') + 1).filter((call) => !call.startsWith('log ')))
    .toEqual([`git merge --ff-only --no-overwrite-ignore ${latest}`, install, 'backup', 'prune backups', 'bun src/cli.ts setup']);
});

test('a migration failure rolls back Git, dependencies and the database in order', async () => {
  const { backup, calls, output, runner } = fixture({ migrationFails: true, instance: 'verified' });
  await expect(upgradeCommand([], runner)).rejects.toThrow('Rollback completed');
  expect(calls.slice(calls.indexOf(`git reset --hard ${old}`)).filter((call) => !call.startsWith('log ')))
    .toEqual([`git reset --hard ${old}`, install, `restore ${backup}`, 'restart 4800 open=false']);
  expect(output.join('\n')).toContain('Test migration failed');
});

test('a verified running instance is stopped and restarted with the same options', async () => {
  const { calls, runner } = fixture({ instance: 'verified' });
  await upgradeCommand([], runner);
  expect(calls.indexOf(`SIGTERM ${server.pid}`)).toBeLessThan(calls.indexOf('backup'));
  expect(calls.indexOf('bun src/cli.ts setup')).toBeLessThan(calls.indexOf('restart 4800 open=false'));
});

test('--no-open overrides a running instance’s browser preference', async () => {
  const defaultOpen = fixture({ instance: 'verified', opensBrowser: true });
  await upgradeCommand([], defaultOpen.runner);
  expect(defaultOpen.calls).toContain('restart 4800 open=true');

  const noOpen = fixture({ instance: 'verified', opensBrowser: true });
  await upgradeCommand(['--no-open'], noOpen.runner);
  expect(noOpen.calls).toContain('restart 4800 open=false');
});

test('--no-restart stops a running instance for migration and leaves it stopped', async () => {
  const { calls, runner } = fixture({ instance: 'verified' });
  await upgradeCommand(['--no-restart'], runner);
  expect(calls).toContain(`SIGTERM ${server.pid}`);
  expect(calls.some((call) => call.startsWith('restart'))).toBe(false);
});

for (const instance of ['stale', 'reused'] as const) {
  test(`a ${instance} PID record is removed without stopping or restarting a process`, async () => {
    const { calls, runner } = fixture({ instance });
    await upgradeCommand([], runner);
    expect(calls).toContain('remove pid');
    expect(calls.some((call) => /^(SIGTERM|restart)/.test(call))).toBe(false);
  });
}

test('a live foreign process is neither signalled nor disowned', async () => {
  const { calls, runner } = fixture({ instance: 'foreign' });
  await expect(upgradeCommand([], runner)).rejects.toThrow('different process');
  expect(calls.some((call) => /^(SIGTERM|restart|remove pid|git merge)/.test(call))).toBe(false);
});

for (const [counts, message] of [['0\t0', 'Up to date'], ['2\t3', 'Update available: 3 commits']] as const) {
  test(`--check only fetches and reports: ${message}`, async () => {
    const { calls, output, runner } = fixture({ counts, status: '?? note.txt' });
    await upgradeCommand(['--check'], runner);
    expect(calls.filter((call) => !call.startsWith('log '))).toEqual([
      'git fetch origin main',
      'git rev-parse --verify refs/remotes/origin/main',
      `git rev-list --left-right --count HEAD...${latest}`,
    ]);
    expect(output).toEqual([message]);
  });
}
