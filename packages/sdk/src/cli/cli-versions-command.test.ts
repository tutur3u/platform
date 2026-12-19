import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activateRelease: vi.fn(),
  currentVersion: vi.fn(),
  installRelease: vi.fn(),
  listReleases: vi.fn(),
  pruneReleases: vi.fn(),
  refreshGuardAfterUpgrade: vi.fn(),
  runsFromStore: vi.fn(),
  upgradeCli: vi.fn(),
}));
vi.mock('./git-guard-upgrade', () => ({
  refreshGuardAfterUpgrade: mocks.refreshGuardAfterUpgrade,
}));
vi.mock('./upgrade', () => ({ upgradeCli: mocks.upgradeCli }));
vi.mock('./cli-versions', () => ({
  activateRelease: mocks.activateRelease,
  cliStore: () => '/home/me/.tuturuuu/cli',
  currentVersion: mocks.currentVersion,
  installRelease: mocks.installRelease,
  listReleases: mocks.listReleases,
  pruneReleases: mocks.pruneReleases,
  releaseEntry: (dir: string) =>
    `${dir}/node_modules/tuturuuu/dist/cli/index.js`,
  runsFromStore: mocks.runsFromStore,
}));

import { runUpgrade } from './cli-versions-command';
import { runCli } from './commands';
import { getHelpOutput } from './help';

afterEach(() => {
  vi.clearAllMocks();
  mocks.currentVersion.mockReset();
  mocks.activateRelease.mockReset();
  mocks.installRelease.mockReset();
  mocks.runsFromStore.mockReset();
  vi.restoreAllMocks();
});

const output = (write: { mock: { calls: unknown[][] } }) =>
  write.mock.calls.map(([chunk]) => String(chunk)).join('');

const installed = (version: string) => ({
  path: `/home/me/.tuturuuu/cli/versions/${version}`,
  release: { version, files: 1, integrity: 'sha512-x' },
  reused: false,
});

describe('ttr upgrade routing', () => {
  it('keeps the bare command on the legacy global upgrade without a store', async () => {
    mocks.currentVersion.mockResolvedValue(undefined);
    await runUpgrade(undefined, [], false);
    expect(mocks.currentVersion).toHaveBeenCalledWith('/home/me/.tuturuuu/cli');
    expect(mocks.upgradeCli).toHaveBeenCalledOnce();
    expect(mocks.installRelease).not.toHaveBeenCalled();
    expect(mocks.activateRelease).not.toHaveBeenCalled();
  });

  it('installs and activates the latest release when a store is active (GH-1678)', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.33.0');
    mocks.installRelease.mockResolvedValue(installed('0.34.0'));
    mocks.activateRelease.mockResolvedValue({
      release: { version: '0.34.0' },
      previous: '0.33.0',
      shims: true,
    });
    await runUpgrade(undefined, [], false);
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
    expect(mocks.installRelease).toHaveBeenCalledWith({ spec: 'latest' });
    expect(mocks.activateRelease).toHaveBeenCalledWith({
      version: '0.34.0',
      expectCurrent: '0.33.0',
    });
    expect(mocks.installRelease.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.activateRelease.mock.invocationCallOrder[0] ?? 0
    );
    expect(mocks.refreshGuardAfterUpgrade).toHaveBeenCalledWith(
      '/home/me/.tuturuuu/cli/versions/0.34.0/node_modules/tuturuuu/dist/cli/index.js'
    );
    // The guard moves only after the release is active.
    expect(mocks.activateRelease.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.refreshGuardAfterUpgrade.mock.invocationCallOrder[0] ?? 0
    );
    const output = write.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(output).toContain('Activated tuturuuu@0.34.0 (previous: 0.33.0)');
    expect(output).toContain('Roll back with: ttr upgrade activate 0.33.0');
  });

  it('does not activate anything when the store is already on latest', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.34.0');
    mocks.installRelease.mockResolvedValue({
      ...installed('0.34.0'),
      reused: true,
    });
    await runUpgrade(undefined, [], false);
    expect(mocks.activateRelease).not.toHaveBeenCalled();
    expect(mocks.refreshGuardAfterUpgrade).not.toHaveBeenCalled();
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
  });

  it('never downgrades a newer current release to the registry latest', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.35.0-dev.1.abcdef0');
    mocks.installRelease.mockResolvedValue(installed('0.34.0'));
    await runUpgrade(undefined, [], false);
    expect(mocks.activateRelease).not.toHaveBeenCalled();
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
    expect(write.mock.calls.map(([chunk]) => String(chunk)).join('')).toContain(
      'nothing was activated'
    );
  });

  it('activates a stable release over its own dev prerelease', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.34.1-dev.154.653c637');
    mocks.installRelease.mockResolvedValue(installed('0.34.1'));
    mocks.activateRelease.mockResolvedValue({
      release: { version: '0.34.1' },
      previous: '0.34.1-dev.154.653c637',
      shims: false,
    });
    await runUpgrade(undefined, [], false);
    expect(mocks.activateRelease).toHaveBeenCalledWith({
      version: '0.34.1',
      expectCurrent: '0.34.1-dev.154.653c637',
    });
  });

  it('never replaces a stable release with a same-core prerelease tagged latest', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.34.1');
    mocks.installRelease.mockResolvedValue(installed('0.34.1-dev.5.abcdef0'));
    await runUpgrade(undefined, [], false);
    expect(mocks.activateRelease).not.toHaveBeenCalled();
    expect(mocks.refreshGuardAfterUpgrade).not.toHaveBeenCalled();
    expect(output(write)).toContain('nothing was activated');
  });

  it('names the release activation replaced in the rollback hint', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.33.0');
    mocks.installRelease.mockResolvedValue(installed('0.34.0'));
    mocks.activateRelease.mockResolvedValue({
      release: { version: '0.34.0' },
      previous: '0.33.5',
      shims: false,
    });
    await runUpgrade(undefined, [], false);
    expect(output(write)).toContain(
      'Roll back with: ttr upgrade activate 0.33.5'
    );
  });

  it('surfaces a refused activation without a global install or guard move', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.33.0');
    mocks.installRelease.mockResolvedValue(installed('0.34.0'));
    mocks.activateRelease.mockRejectedValue(
      new Error(
        'Resource shims were not handed to tuturuuu@0.34.0, so nothing was activated: busy'
      )
    );
    await expect(runUpgrade(undefined, [], false)).rejects.toThrow(
      /nothing was activated: busy/u
    );
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
    expect(mocks.refreshGuardAfterUpgrade).not.toHaveBeenCalled();
  });

  it('says when the running ttr is outside the store it upgraded', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.34.0');
    mocks.installRelease.mockResolvedValue(installed('0.34.0'));
    mocks.runsFromStore.mockReturnValue(false);
    await runUpgrade(undefined, [], false);
    expect(output(write)).toContain('Already on the latest release');
    expect(output(write)).toContain(
      'A globally installed tuturuuu package was left unchanged'
    );
    write.mockClear();
    mocks.runsFromStore.mockReturnValue(true);
    await runUpgrade(undefined, [], false);
    expect(output(write)).not.toContain('runs outside the side-by-side store');
  });

  it('stops before activation when the side-by-side install fails', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.currentVersion.mockResolvedValue('0.33.0');
    mocks.installRelease.mockRejectedValue(new Error('bun install failed'));
    await expect(runUpgrade(undefined, [], false)).rejects.toThrow(
      /bun install failed/u
    );
    expect(mocks.activateRelease).not.toHaveBeenCalled();
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
  });

  it('never turns an unknown subcommand into a global install', async () => {
    await expect(runUpgrade('instal', ['0.29.0'], false)).rejects.toThrow(
      /Unknown upgrade action "instal"/u
    );
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
  });

  it.each([
    ['--no-update-check', 'list'],
    ['--no-update-check=invalid'],
    ['status'],
    ['show'],
    ['version'],
    ['--json'],
    ['--keep', '2'],
    ['list', 'extra'],
    ['install', '1', 'extra'],
    ['list', '--json=false'],
    ['activate', '1', '--keep', '2'],
  ])('rejects unsupported upgrade arguments: %j', async (...argv) => {
    await expect(runCli(['upgrade', ...argv])).rejects.toThrow(
      /Usage: ttr upgrade/u
    );
    for (const mutation of [
      mocks.upgradeCli,
      mocks.installRelease,
      mocks.activateRelease,
      mocks.pruneReleases,
    ])
      expect(mutation).not.toHaveBeenCalled();
  });

  it.each([['--unknown'], ['--unknown=value'], ['list', '--unknown']])(
    'rejects unknown flags before any upgrade action: %j',
    async (...argv) => {
      await expect(runCli(['upgrade', ...argv])).rejects.toMatchObject({
        exitCode: 2,
        message: expect.stringMatching(
          /Unknown flag "--unknown"\. Did you mean --/u
        ),
      });
      expect(mocks.upgradeCli).not.toHaveBeenCalled();
      expect(mocks.installRelease).not.toHaveBeenCalled();
      expect(mocks.listReleases).not.toHaveBeenCalled();
    }
  );

  it.each([[], ['--json']])(
    'lists releases without any mutation: %j',
    async (...argv) => {
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      mocks.listReleases.mockResolvedValue([]);
      await runCli(['upgrade', 'list', ...argv]);
      expect(mocks.listReleases).toHaveBeenCalledOnce();
      for (const mutation of [
        mocks.upgradeCli,
        mocks.installRelease,
        mocks.activateRelease,
        mocks.pruneReleases,
      ])
        expect(mutation).not.toHaveBeenCalled();
    }
  );

  it('routes side-by-side subcommands with their arguments', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.installRelease.mockResolvedValue({
      path: '/v',
      release: { version: '0.29.0', files: 1, integrity: 'sha512-x' },
      reused: false,
    });
    mocks.pruneReleases.mockResolvedValue([]);
    await runUpgrade('install', [], true);
    expect(mocks.installRelease).toHaveBeenCalledWith({ spec: 'latest' });
    await runUpgrade('prune', [], true, '2');
    expect(mocks.pruneReleases).toHaveBeenCalledWith({ keep: 2 });
    await expect(runUpgrade('activate', [], true)).rejects.toThrow(
      /ttr upgrade activate <version>/u
    );
    expect(mocks.activateRelease).not.toHaveBeenCalled();
    expect(mocks.upgradeCli).not.toHaveBeenCalled();
  });

  it('refreshes the git guard through the activated release', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    mocks.activateRelease.mockResolvedValue({
      release: { version: '1.2.3' },
      previous: '1.2.2',
      shims: false,
    });
    await runUpgrade('activate', ['1.2.3'], true);
    write.mockRestore();
    // An explicit activation is deliberate: it is not conditional on current.
    expect(mocks.activateRelease).toHaveBeenCalledWith({ version: '1.2.3' });
    expect(mocks.refreshGuardAfterUpgrade).toHaveBeenCalledWith(
      '/home/me/.tuturuuu/cli/versions/1.2.3/node_modules/tuturuuu/dist/cli/index.js'
    );
  });

  it('documents the side-by-side subcommands in scoped help', () => {
    const help = getHelpOutput('upgrade');
    expect(help).toContain('Usage: ttr upgrade [install|activate|list|prune]');
    for (const action of ['install', 'activate', 'list', 'prune'])
      expect(help).toContain(`ttr upgrade ${action}`);
  });
});
