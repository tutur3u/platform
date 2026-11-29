import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { decodeCommitRun } from './devbox-commit-run';
import { commitRunCommand } from './resources-box-offload';
import { diskGate } from './resources-disk-gate';

describe('admission disk floor and command integrity', () => {
  const volume = (free: number) => async () => ({
    freeBytes: free * 1024 ** 3,
    totalBytes: 500 * 1024 ** 3,
    inodeFreePercent: 50,
  });
  it('refuses below 50 GiB and admits at/above it; explicit floors remain configurable', async () => {
    expect(await diskGate('/job', {}, volume(49.9))).toMatchObject({
      admit: false,
    });
    expect(await diskGate('/job', {}, volume(50))).toMatchObject({
      admit: true,
    });
    expect(
      await diskGate('/job', { TTR_RESOURCES_MIN_FREE_GIB: '60' }, volume(55))
    ).toMatchObject({ admit: false });
    expect(
      await diskGate('/job', { TTR_RESOURCES_MIN_FREE_GIB: 'bad' }, volume(100))
    ).toMatchObject({ admit: false, unknown: true });
  });
  it('admits large volumes above the absolute floor without a default percentage refusal', async () => {
    const large = async () => ({
      freeBytes: 316 * 1024 ** 3,
      totalBytes: 7449 * 1024 ** 3,
      inodeFreePercent: 98,
    });
    expect(await diskGate('/job', {}, large)).toMatchObject({ admit: true });
    expect(
      await diskGate('/job', { TTR_STORAGE_MIN_FREE_PERCENT: '5' }, large)
    ).toMatchObject({ admit: false });
  });
  it('round trips argv and explicit env values through the remote envelope without shell expansion', () => {
    const value = ' spaces $HOME $(exit 99) `exit 99` ; " \\ newline\n';
    const argv = [
      '/usr/bin/env',
      `TTR_LITERAL=${value}`,
      process.execPath,
      '-e',
      'process.stdout.write(JSON.stringify({args:process.argv.slice(1),value:process.env.TTR_LITERAL}))',
      value,
      '--workers=99',
    ];
    const decoded = decodeCommitRun(
      commitRunCommand('a'.repeat(40), 'packages/sdk', argv)
    );
    expect(decoded.command).toEqual(argv);
    const output = execFileSync(decoded.command[0]!, decoded.command.slice(1), {
      encoding: 'utf8',
      shell: false,
    });
    expect(JSON.parse(output)).toEqual({
      args: [value, '--workers=99'],
      value,
    });
  });
});
