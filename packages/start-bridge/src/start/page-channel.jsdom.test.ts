// @vitest-environment jsdom
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import { expect, it, vi } from 'vitest';
import { pageLifetime } from './page-lifetime';

it('installs the local fence even when channel construction is denied', async () => {
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      constructor() {
        throw new Error('blocked');
      }
    }
  );
  try {
    const client = pageLifetime();
    const before = client.snapshot();
    announceSessionEnding();
    expect(client.snapshot()).toBeGreaterThan(before);
  } finally {
    vi.unstubAllGlobals();
  }
});
