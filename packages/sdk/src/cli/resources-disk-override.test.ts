import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runResourcesCommand } from './resources';
import { atomicJson, defaultResourceConfig } from './resources-config';
import { diskAdmission } from './resources-disk-admission';
import { diskGate, resourceDiskEnvironment } from './resources-disk-gate';
import {
  DiskOverrideDenied,
  sanitizeBlockedOverrideField,
} from './resources-disk-override';
import { proposedHostRegistry } from './resources-hosts-config';
import { installResourceShims } from './resources-setup';
import { bun } from './resources-test-fixtures';

const { statfs } = vi.hoisted(() => ({ statfs: vi.fn() }));

vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  statfs,
}));
vi.mock('./resources-hosts-cli', async (original) => {
  const cli = await original<typeof import('./resources-hosts-cli')>();
  return {
    ...cli,
    hostsDependencies: (
      options: Parameters<typeof cli.hostsDependencies>[0]
    ) => ({ ...cli.hostsDependencies(options), pollMs: 0 }),
  };
});
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>();
  return { ...os, homedir: () => process.env.HOME || os.tmpdir() };
});
vi.mock('./resources-policy-account', () => ({
  resourcePolicyAccount: async () => ({
    uid: process.getuid!(),
    homedir: home,
  }),
}));
vi.mock('./resources-diagnostics', async (original) => ({
  ...(await original<typeof import('./resources-diagnostics')>()),
  memoryPressure: async () => ({ blocked: false, reason: null }),
}));

function mockDisk(freeGiB: number, freeInodes = 90) {
  statfs.mockResolvedValue({
    bsize: 1024 ** 3,
    blocks: 500,
    bavail: freeGiB,
    files: 100,
    ffree: freeInodes,
  });
}

let home: string;
let queue: string;
let marker: string;
let audit: string;
let command: string[];
let stderr: ReturnType<typeof vi.spyOn<typeof process.stderr, 'write'>>;
let exitCode: typeof process.exitCode;
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'ttr-disk-override-')));
  queue = join(home, 'queue-home');
  marker = join(home, 'workload');
  audit = join(home, '.t3', 'logs', 'ignore-disk-blocks.log');
  command = [
    process.execPath,
    '-e',
    `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`,
  ];
  vi.stubEnv('HOME', home);
  vi.stubEnv('TTR_RESOURCES_HOME', queue);
  vi.stubEnv('TTR_STORAGE_HOME', join(home, 'storage'));
  vi.stubEnv('TTR_RESOURCES_IGNORE_DISK', '');
  vi.stubEnv('TTR_RESOURCES_BYPASS', '');
  vi.stubEnv('TTR_RESOURCES_MIN_FREE_GIB', undefined);
  vi.stubEnv('TTR_STORAGE_MIN_FREE', undefined);
  vi.stubEnv('TTR_STORAGE_MIN_FREE_PERCENT', undefined);
  vi.stubEnv('TTR_STORAGE_MIN_FREE_INODE_PERCENT', undefined);
  mockDisk(40);
  stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  exitCode = process.exitCode;
});

afterEach(async () => {
  process.exitCode = exitCode;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

async function expectRefusal(args: string[]) {
  await runResourcesCommand(args);
  expect(process.exitCode).toBe(2);
  expect(stderr).toHaveBeenCalledWith(
    expect.stringMatching(
      /blocked by operator policy.*ttr storage suggest.*ttr storage prune.*another host/u
    )
  );
  expect(stderr.mock.calls.flat().join(' ')).not.toMatch(
    /--ignore-disk|TTR_RESOURCES_IGNORE_DISK/u
  );
  await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
}

it('blocks the flag before dispatch and writes one private audit record', async () => {
  const args = [
    'run',
    '--ignore-disk',
    '--',
    ...command,
    'line\nbreak | argument',
  ];
  await expectRefusal(args);
  const [line, trailing] = (await readFile(audit, 'utf8')).split('\n');
  const [time, host, pid, ppid, cwd, argv] = line!.split(' | ');
  expect(trailing).toBe('');
  expect(new Date(time!).toISOString()).toBe(time);
  expect(host).toBe(hostname());
  expect(pid).toBe(String(process.pid));
  expect(ppid).toBe(String(process.ppid));
  expect(cwd).toBe(process.cwd());
  expect(JSON.parse(argv!)).toEqual(['resources', ...args]);
  expect((await stat(join(home, '.t3', 'logs'))).mode & 0o777).toBe(0o700);
  expect((await stat(audit)).mode & 0o777).toBe(0o600);
});

it.each([
  ['run', '--'],
  ['shim', process.execPath, '--'],
])(
  'blocks an environment override via %s before unmanaged execution',
  async (action, ...prefix) => {
    vi.stubEnv('TTR_RESOURCES_IGNORE_DISK', '1');
    vi.stubEnv('TTR_RESOURCES_BYPASS', '1');
    await expectRefusal([
      action,
      ...prefix,
      ...(action === 'run' ? command : command.slice(1)),
    ]);
    const lines = (await readFile(audit, 'utf8')).trimEnd().split('\n');
    expect(lines).toHaveLength(1);
  }
);

it('blocks overrides at admission and dequeue before probing', async () => {
  const probe = vi.fn();
  const env = { TTR_RESOURCES_IGNORE_DISK: '1' };
  await expect(diskAdmission({ cwd: home, env, probe })).rejects.toBeInstanceOf(
    DiskOverrideDenied
  );
  await expect(diskGate(home, env, probe)).rejects.toBeInstanceOf(
    DiskOverrideDenied
  );
  expect(probe).not.toHaveBeenCalled();
  expect((await readFile(audit, 'utf8')).trimEnd().split('\n')).toHaveLength(2);
});

async function allowByFile() {
  await mkdir(join(home, '.t3'), { mode: 0o700, recursive: true });
  await writeFile(join(home, '.t3', 'USER-ALLOW-IGNORE-DISK'), '', {
    mode: 0o600,
  });
}

it.each([
  ['TTR_RESOURCES_MIN_FREE_GIB', 40, 30, {}],
  ['TTR_STORAGE_MIN_FREE', 10, 30, { TTR_RESOURCES_MIN_FREE_GIB: '0' }],
  ['TTR_STORAGE_MIN_FREE_INODE_PERCENT', 100, 1, {}],
] as const)(
  'requires operator threshold authorization for %s',
  async (variable, freeGiB, inodeFreePercent, additional) => {
    const env = {
      ...additional,
      [variable]: '0',
      TTR_STORAGE_HOME: join(home, 'blocked-storage'),
    };
    const freeBytes = freeGiB * 1024 ** 3;
    const totalBytes = 500 * 1024 ** 3;
    const probe = async () => ({
      path: home,
      device: 1,
      freeBytes,
      totalBytes,
      usedBytes: totalBytes - freeBytes,
      freePercent: (freeBytes / totalBytes) * 100,
      inodesTotal: 100,
      inodesFree: inodeFreePercent,
      inodeFreePercent,
    });
    expect(await resourceDiskEnvironment(env)).not.toHaveProperty(variable);
    expect(await diskGate(home, env, probe)).toMatchObject({ admit: false });
    const admission = {
      cwd: home,
      env,
      probe,
      reclaim: async () => ({ result: null, note: null }),
      holds: async () => [],
      suggestions: async () => null,
    };
    expect(await diskAdmission(admission)).toMatchObject({ refuse: true });
    expect(await readFile(audit, 'utf8')).toContain(variable);

    await allowByFile();
    expect(await resourceDiskEnvironment(env)).toBe(env);
    expect(await diskGate(home, env, probe)).toMatchObject({ admit: true });
    expect(
      await diskAdmission({
        ...admission,
        env: { ...env, TTR_STORAGE_HOME: join(home, 'allowed-storage') },
      })
    ).toMatchObject({ refuse: false });
  }
);

it('runs a healthy-disk queue bypass without an override audit', async () => {
  mockDisk(400);
  vi.stubEnv('TTR_RESOURCES_BYPASS', '1');

  await runResourcesCommand(['run', '--', ...command]);
  expect(process.exitCode).toBe(0);
  expect(await readFile(marker, 'utf8')).toBe('ran');
  await expect(stat(audit)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(stderr).not.toHaveBeenCalledWith(
    expect.stringContaining('ignore-disk-blocks.log')
  );
});

it.each(['run', 'shim'])(
  'keeps the disk floor for an unapproved %s queue bypass',
  async (action) => {
    vi.stubEnv('TTR_RESOURCES_BYPASS', '1');
    const args =
      action === 'run'
        ? ['run', '--', ...command]
        : ['shim', command[0]!, '--', ...command.slice(1)];

    await runResourcesCommand(args);
    expect(process.exitCode).toBe(75);
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(audit, 'utf8')).toContain('TTR_RESOURCES_BYPASS');

    await allowByFile();
    await runResourcesCommand(args);
    expect(process.exitCode).toBe(0);
    expect(await readFile(marker, 'utf8')).toBe('ran');
  }
);

it('admits the flag end to end when the private allowance file exists', async () => {
  await allowByFile();
  await installResourceShims(queue);
  await runResourcesCommand([
    'run',
    '--ignore-pressure',
    '--ignore-disk',
    '--',
    ...command,
  ]);
  expect(process.exitCode).toBe(0);
  expect(await readFile(marker, 'utf8')).toBe('ran');
  await expect(stat(audit)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('admits a local light job past the dequeue floor only with operator approval', async () => {
  const localQueue = join(home, '.tuturuuu', 'resources');
  vi.stubEnv('TTR_RESOURCES_HOME', localQueue);
  // Host placement uses free bytes. The dequeue gate also checks inodes.
  mockDisk(100, 1);
  const args = [
    'run',
    '--host',
    'auto',
    '--class',
    'light',
    '--ignore-disk',
    '--',
    ...command,
  ];
  await expectRefusal(args);

  const registry = proposedHostRegistry();
  await mkdir(localQueue, { recursive: true, mode: 0o700 });
  await atomicJson(join(localQueue, 'hosts.json'), {
    ...registry,
    hubHostname: hostname(),
    hosts: [{ ...registry.hosts[0], platform: process.platform }],
  });
  await installResourceShims(localQueue);
  await allowByFile();

  await runResourcesCommand(args);
  expect(process.exitCode, stderr.mock.calls.flat().join(' ')).toBe(0);
  expect(await readFile(marker, 'utf8')).toBe('ran');
  expect((await readFile(audit, 'utf8')).trimEnd().split('\n')).toHaveLength(1);
});

it('admits the environment override when the canonical operator config allows it', async () => {
  await atomicJson(join(home, '.tuturuuu', 'resources', 'config.json'), {
    ...defaultResourceConfig(),
    allowIgnoreDisk: true,
  });
  const env = { TTR_RESOURCES_IGNORE_DISK: '1' };
  const probe = vi.fn();
  await expect(diskAdmission({ cwd: home, env, probe })).resolves.toMatchObject(
    { refuse: false }
  );
  await expect(diskGate(home, env, probe)).resolves.toMatchObject({
    admit: true,
  });
  expect(probe).not.toHaveBeenCalled();
  vi.stubEnv('TTR_RESOURCES_IGNORE_DISK', '1');
  await runResourcesCommand([
    'shim',
    process.execPath,
    '--',
    ...command.slice(1),
  ]);
  expect(process.exitCode).toBe(0);
  expect(await readFile(marker, 'utf8')).toBe('ran');
});

it('ignores an alternate HOME, queue config, and symlinked allowance', async () => {
  const alternate = join(home, 'alternate');
  vi.stubEnv('HOME', alternate);
  await atomicJson(join(queue, 'config.json'), {
    ...defaultResourceConfig(),
    allowIgnoreDisk: true,
  });
  await mkdir(join(alternate, '.t3'), { mode: 0o700, recursive: true });
  const flag = join(alternate, '.t3', 'USER-ALLOW-IGNORE-DISK');
  await writeFile(flag, '', { mode: 0o600 });
  await mkdir(join(home, '.t3'), { mode: 0o700 });
  await symlink(flag, join(home, '.t3', 'USER-ALLOW-IGNORE-DISK'));
  await expectRefusal(['run', '--ignore-disk', '--', ...command]);
  expect(await readFile(audit, 'utf8')).toContain(' | ');
});

it('still refuses when the audit log cannot be written', async () => {
  await mkdir(join(home, '.t3', 'logs', 'ignore-disk-blocks.log'), {
    mode: 0o700,
    recursive: true,
  });
  await expectRefusal(['run', '--ignore-disk', '--', ...command]);
  expect(stderr).toHaveBeenCalledWith(
    expect.stringContaining('Warning: could not append')
  );
});

it('anchors Bun policy lookup to the kernel UID with a spoofed HOME and PATH', async () => {
  const os = await vi.importActual<typeof import('node:os')>('node:os');
  const account = os.userInfo();
  const modulePath = fileURLToPath(
    new URL('./resources-policy-account.ts', import.meta.url)
  );
  const code = `const { resourcePolicyAccount } = await import(${JSON.stringify(modulePath)}); console.log(JSON.stringify(await resourcePolicyAccount()));`;
  const out = execFileSync(bun, ['--no-env-file', '-e', code], {
    encoding: 'utf8',
    env: { HOME: home, USER: 'fixture', LOGNAME: 'fixture', PATH: home },
  });
  expect(JSON.parse(out)).toEqual({
    uid: account.uid,
    homedir: account.homedir,
  });
});

it('exits 2 and records one denial from the Bun shim entry process', async () => {
  const uid = process.getuid!();
  const loader = join(home, 'shim-loader.ts');
  const account = fileURLToPath(
    new URL('./resources-policy-account.ts', import.meta.url)
  );
  const entry = fileURLToPath(new URL('./resources-entry.ts', import.meta.url));
  await writeFile(
    loader,
    `import { mock } from 'bun:test';
mock.module(${JSON.stringify(account)}, () => ({
  resourcePolicyAccount: async () => (${JSON.stringify({ uid, homedir: home })}),
}));
await import(${JSON.stringify(entry)});`
  );
  const result = spawnSync(
    bun,
    ['--no-env-file', loader, 'shim', command[0]!, '--', ...command.slice(1)],
    {
      cwd: home,
      env: { ...process.env, TTR_RESOURCES_IGNORE_DISK: '1' },
      encoding: 'utf8',
      timeout: 5_000,
    }
  );
  expect(result.status, result.stderr).toBe(2);
  expect(result.stderr).toContain('blocked by operator policy');
  expect(result.stderr).not.toContain('Warning:');
  await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await readFile(audit, 'utf8')).trimEnd().split('\n')).toHaveLength(1);
});

it('escapes every pipe and line-break delimiter in audit log fields', () => {
  const sanitized = sanitizeBlockedOverrideField('/tmp/a|b|c\r\nd|e\nf');
  expect(sanitized).toBe('/tmp/a\\u007cb\\u007cc\\r\\nd\\u007ce\\nf');
  expect(sanitized).not.toMatch(/[\r\n|]/u);
});
