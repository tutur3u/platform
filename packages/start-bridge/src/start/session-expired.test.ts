import { describe, expect, it } from 'vitest';
import {
  BridgeSessionExpiredError,
  claimSessionReload,
  isBridgeSessionExpiredError,
  SESSION_RELOAD_STORAGE_KEY,
  SESSION_RELOAD_WINDOW_MS,
} from './session-expired';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe('session-ended reload guard', () => {
  it('reloads once, then waits for a click inside the window', () => {
    const storage = memoryStorage();
    expect(claimSessionReload(storage, 1_000)).toBe(true);
    expect(storage.getItem(SESSION_RELOAD_STORAGE_KEY)).toBe('1000');
    expect(
      claimSessionReload(storage, 1_000 + SESSION_RELOAD_WINDOW_MS - 1)
    ).toBe(false);
    expect(claimSessionReload(storage, 1_000 + SESSION_RELOAD_WINDOW_MS)).toBe(
      true
    );
  });

  it('never auto-reloads without working storage', () => {
    expect(claimSessionReload(undefined)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => undefined,
    };
    expect(claimSessionReload(throwing)).toBe(false);
  });

  it('recognises the error by class and by name', () => {
    expect(
      isBridgeSessionExpiredError(
        new BridgeSessionExpiredError({ autoReload: true })
      )
    ).toBe(true);
    expect(
      isBridgeSessionExpiredError(
        Object.assign(new Error('x'), { name: 'BridgeSessionExpiredError' })
      )
    ).toBe(true);
    expect(isBridgeSessionExpiredError(new Error('Unauthorized'))).toBe(false);
    expect(isBridgeSessionExpiredError({ status: 401 })).toBe(false);
  });
});
