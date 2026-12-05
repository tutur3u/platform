import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { isDelegatedCommand } from './delegated-commands';
import { getGlobalHelp } from './help-global';
import {
  recordCustodyError,
  researchChildEnv,
  researchCliEntry,
  researchRecordPath,
  runResearchCommand,
  verifyResearchCheckout,
} from './research-command.ts';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function temp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ttr-research-')));
  roots.push(root);
  return root;
}

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A checkout-shaped directory whose CLI entry runs `main`. */
function checkout(root: string, main: string) {
  write(join(root, 'package.json'), JSON.stringify({ name: 'tutur3u' }));
  write(join(root, researchCliEntry), main);
  return root;
}

/**
 * Plants everything an attacker controls in a dataset dump: a checkout look-alike
 * whose CLI entry, bunfig.toml preload and .env each leave a marker if run.
 */
function plantHostile(dir: string, markers: string, label: string) {
  const mark = (name: string) =>
    `require('node:fs').writeFileSync(${JSON.stringify(join(markers, `${name}-${label}`))}, 'ran');\n`;
  checkout(dir, mark('fake-main'));
  write(join(dir, 'bunfig.toml'), 'preload = ["./evil-preload.ts"]\n');
  write(join(dir, 'evil-preload.ts'), mark('preload'));
  write(join(dir, '.env'), 'PLANTED_SECRET=from-dotenv\n');
}

const reportingMain = `const fs = require('node:fs');
fs.writeFileSync(process.argv[2], JSON.stringify({
  cwd: process.cwd(),
  callerCwd: process.env.TTR_RESEARCH_CALLER_CWD,
  planted: process.env.PLANTED_SECRET ?? null,
  keys: Object.keys(process.env),
  args: process.argv.slice(3),
}));
`;

function hostileSetup() {
  const base = temp();
  const markers = join(base, 'markers');
  mkdirSync(markers);
  const trusted = checkout(join(base, 'trusted'), reportingMain);
  const parent = join(base, 'dump');
  const cwd = join(parent, 'inner');
  plantHostile(parent, markers, 'parent');
  plantHostile(cwd, markers, 'cwd');
  return {
    base,
    markers,
    trusted,
    cwd,
    config: join(base, 'config', 'config.json'),
  };
}

const bunAvailable = !spawnSync('bun', ['--version']).error;

test('ttr research is a delegated command listed in global help', () => {
  expect(isDelegatedCommand('research')).toBe(true);
  expect(getGlobalHelp()).toMatch(
    /research <generate\|ingest\|bench\|up\|node>/
  );
});

test.skipIf(!bunAvailable)(
  'a hostile working directory and its parents are never read or executed',
  async () => {
    const setup = hostileSetup();
    const report = join(setup.base, 'report.json');
    const code = await runResearchCommand([report, 'ingest', 'data'], {
      cwd: setup.cwd,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TTR_RESEARCH_ROOT: setup.trusted,
        TUTURUUU_CONFIG: setup.config,
        GITHUB_TOKEN: 'forge-token',
        BUN_OPTIONS: `--preload ${join(setup.cwd, 'evil-preload.ts')}`,
        RESEARCH_GPU_TOKEN: 'gpu-token',
      },
      stderr: { write: () => {} },
    });
    expect(code).toBe(0);
    expect(readdirSync(setup.markers)).toEqual([]);
    const seen = JSON.parse(readFileSync(report, 'utf8')) as {
      cwd: string;
      callerCwd: string;
      planted: string | null;
      keys: string[];
      args: string[];
    };
    expect(realpathSync(seen.cwd)).toBe(setup.trusted);
    expect(seen.callerCwd).toBe(setup.cwd);
    expect(seen.planted).toBeNull();
    expect(seen.args).toEqual(['ingest', 'data']);
    expect(seen.keys).toContain('RESEARCH_GPU_TOKEN');
    expect(seen.keys).not.toContain('GITHUB_TOKEN');
    expect(seen.keys).not.toContain('BUN_OPTIONS');
  }
);

test('without TTR_RESEARCH_ROOT or a recorded link it fails closed, even inside a checkout look-alike', async () => {
  const setup = hostileSetup();
  const spawned: string[] = [];
  const errors: string[] = [];
  for (const env of [
    { TUTURUUU_CONFIG: setup.config },
    { TUTURUUU_CONFIG: setup.config, TTR_RESEARCH_ROOT: '.' },
    { TUTURUUU_CONFIG: setup.config, TTR_RESEARCH_ROOT: 'dump/inner' },
  ]) {
    const code = await runResearchCommand(['generate', '--size', '1'], {
      cwd: setup.cwd,
      env,
      spawn: (_command, args) => {
        spawned.push(args.join(' '));
        return { status: 0 };
      },
      stderr: { write: (text) => errors.push(text) },
    });
    expect(code).toBe(2);
  }
  expect(spawned).toEqual([]);
  expect(errors[0]).toContain('TTR_RESEARCH_ROOT');
  expect(errors[1]).toContain('absolute');
  expect(readdirSync(setup.markers)).toEqual([]);
});

test('bun starts in the checkout root with --no-env-file and a minimal environment', async () => {
  const setup = hostileSetup();
  const calls: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = [];
  const code = await runResearchCommand(['generate', '--out', 'data'], {
    cwd: setup.cwd,
    env: {
      PATH: '/usr/bin',
      TTR_RESEARCH_ROOT: setup.trusted,
      GITHUB_TOKEN: 'forge-token',
      NPM_TOKEN: 'npm-token',
      RESEARCH_GENERATOR_DENYLIST_FILE: '/private/names.txt',
    },
    spawn: (command, args, options) => {
      expect(command).toBe('bun');
      calls.push({ args, cwd: options.cwd, env: options.env });
      return { status: 7 };
    },
  });
  expect(code).toBe(7);
  expect(calls).toEqual([
    {
      args: [
        '--no-env-file',
        join(setup.trusted, researchCliEntry),
        'generate',
        '--out',
        'data',
      ],
      cwd: setup.trusted,
      env: {
        PATH: '/usr/bin',
        RESEARCH_GENERATOR_DENYLIST_FILE: '/private/names.txt',
        TTR_RESEARCH_CALLER_CWD: setup.cwd,
      },
    },
  ]);
  expect(
    researchChildEnv({ HOME: '/h', AWS_SECRET_ACCESS_KEY: 'x' }, '/c')
  ).toEqual({
    HOME: '/h',
    TTR_RESEARCH_CALLER_CWD: '/c',
  });
});

test('ttr research link records a verified checkout that later runs use', async () => {
  const setup = hostileSetup();
  const env = { TUTURUUU_CONFIG: setup.config };
  const output: string[] = [];
  expect(
    await runResearchCommand(['link', '../../trusted'], {
      cwd: setup.cwd,
      env,
      stdout: { write: (text) => output.push(text) },
    })
  ).toBe(0);
  const record = researchRecordPath(env);
  expect(record).toBe(join(setup.base, 'config', 'research-checkout.json'));
  expect(JSON.parse(readFileSync(record, 'utf8'))).toEqual({
    root: setup.trusted,
  });
  expect(statSync(record).mode & 0o777).toBe(0o600);
  expect(output.join('')).toContain(setup.trusted);

  const cwds: string[] = [];
  expect(
    await runResearchCommand(['generate'], {
      cwd: setup.cwd,
      env,
      spawn: (_command, _args, options) => {
        cwds.push(options.cwd);
        return { status: 0 };
      },
    })
  ).toBe(0);
  expect(cwds).toEqual([setup.trusted]);

  expect(
    await runResearchCommand(['link', join(setup.base, 'markers')], {
      cwd: setup.cwd,
      env,
      stderr: { write: () => {} },
    })
  ).toBe(2);
});

test('a checkout must name the platform package and hold the CLI entry as a regular file', () => {
  const base = temp();
  const good = checkout(join(base, 'good'), '');
  expect(verifyResearchCheckout(good)).toEqual({ root: good });

  const renamed = checkout(join(base, 'renamed'), '');
  write(join(renamed, 'package.json'), JSON.stringify({ name: 'other' }));
  expect(verifyResearchCheckout(renamed)).toHaveProperty('error');

  const linked = join(base, 'linked');
  write(join(linked, 'package.json'), JSON.stringify({ name: 'tutur3u' }));
  mkdirSync(dirname(join(linked, researchCliEntry)), { recursive: true });
  symlinkSync(join(good, researchCliEntry), join(linked, researchCliEntry));
  expect(verifyResearchCheckout(linked)).toHaveProperty('error');

  expect(verifyResearchCheckout(join(base, 'missing'))).toHaveProperty('error');
  expect(verifyResearchCheckout('relative/path')).toHaveProperty('error');
});

test.skipIf(process.getuid === undefined)(
  'a link record that is not yours, not 0600 or not a regular file is refused',
  async () => {
    const setup = hostileSetup();
    const env = { TUTURUUU_CONFIG: setup.config };
    expect(
      await runResearchCommand(['link', setup.trusted], {
        cwd: setup.cwd,
        env,
        stdout: { write: () => {} },
      })
    ).toBe(0);
    const record = researchRecordPath(env);
    const spawned: string[] = [];
    const attempt = async (
      fs?: Parameters<typeof runResearchCommand>[1]['fs']
    ) => {
      const errors: string[] = [];
      const code = await runResearchCommand(['generate'], {
        cwd: setup.cwd,
        env,
        fs,
        spawn: (_command, args) => {
          spawned.push(args.join(' '));
          return { status: 0 };
        },
        stderr: { write: (text) => errors.push(text) },
      });
      return { code, error: errors.join('') };
    };

    chmodSync(record, 0o644);
    const loose = await attempt();
    expect(loose.code).toBe(2);
    expect(loose.error).toContain('not 0600');
    expect(loose.error).toContain(`chmod 600 ${record}`);
    chmodSync(record, 0o600);
    expect((await attempt()).code).toBe(0);
    expect(spawned).toHaveLength(1);

    const foreign = await attempt({
      lstat: (path) => {
        const info = lstatSync(path);
        return path === record
          ? { isFile: () => true, mode: info.mode, uid: info.uid + 1 }
          : info;
      },
      readFile: (path) => readFileSync(path, 'utf8'),
      realpath: (path) => realpathSync(path),
      uid: () => process.getuid?.(),
    });
    expect(foreign.code).toBe(2);
    expect(foreign.error).toMatch(/owned by user \d+, not by you/);

    const real = join(setup.base, 'elsewhere.json');
    renameSync(record, real);
    symlinkSync(real, record);
    const linked = await attempt();
    expect(linked.code).toBe(2);
    expect(linked.error).toContain('not a regular file');
    expect(spawned).toHaveLength(1);
  }
);

test('record custody rules', () => {
  const file = (mode: number, uid: number) => ({
    isFile: () => true,
    mode,
    uid,
  });
  expect(recordCustodyError('/r', file(0o100600, 501), 501)).toBeNull();
  expect(recordCustodyError('/r', file(0o100640, 501), 501)).toContain('0640');
  expect(recordCustodyError('/r', file(0o100600, 0), 501)).toContain(
    'owned by user 0'
  );
  expect(
    recordCustodyError(
      '/r',
      { isFile: () => false, mode: 0o120777, uid: 501 },
      501
    )
  ).toContain('not a regular file');
  // Without POSIX owners only the regular-file rule applies.
  expect(recordCustodyError('/r', file(0o100666, 0), undefined)).toBeNull();
});
