import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { toWebRelease } from './web-release';

describe('web release version', () => {
  it('pairs the platform version with the deployed short commit', () => {
    expect(
      toWebRelease({ version: '0.73.0', shortCommitHash: 'E4C1644' })
    ).toEqual({ version: '0.73.0', build: 'e4c1644' });
  });

  it('drops the build for unstamped local builds', () => {
    expect(
      toWebRelease({ version: '0.73.0', shortCommitHash: 'local' })
    ).toEqual({ version: '0.73.0', build: null });
  });
});
