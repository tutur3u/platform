import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refreshGuardAfterUpgrade: vi.fn(),
  spawn: vi.fn(),
}));
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));
vi.mock('./git-guard-upgrade', () => ({
  refreshGuardAfterUpgrade: mocks.refreshGuardAfterUpgrade,
}));

import { upgradeCli, upgradeFailureMessage } from './upgrade';

afterEach(() => {
  mocks.spawn.mockReset();
  vi.restoreAllMocks();
});

function exitingChild(code: number | null) {
  const child = new EventEmitter();
  queueMicrotask(() => child.emit('exit', code));
  return child;
}

describe('legacy global ttr upgrade (GH-1678)', () => {
  it('points a failed bun i -g at the side-by-side install', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.spawn.mockImplementation(() => exitingChild(1));
    await expect(upgradeCli()).rejects.toThrow(upgradeFailureMessage(1));
    expect(mocks.spawn).toHaveBeenCalledWith(
      'bun',
      ['i', '-g', 'tuturuuu'],
      expect.objectContaining({ shell: false })
    );
    expect(mocks.refreshGuardAfterUpgrade).not.toHaveBeenCalled();
  });

  it('names the exit code and both side-by-side steps', () => {
    const message = upgradeFailureMessage(1);
    expect(message).toContain('exit code 1');
    expect(message).toContain('ttr upgrade install');
    expect(message).toContain('ttr upgrade activate <version>');
    expect(upgradeFailureMessage(null)).toContain('exit code unknown');
  });
});
