import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const read = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));
vi.mock('./mobile-version-policy', () => ({ getMobileVersionPolicies: read }));

const testflight = 'https://testflight.apple.com/join/abc';
const testing = 'https://play.google.com/apps/testing/com.tuturuuu.app.mobile';
const START = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;

const policies = (storeUrl: string | null) => ({
  ios: { storeUrl, effectiveVersion: null },
  android: { storeUrl: null, effectiveVersion: null },
});

// A new copy of the module for each test starts without earlier settings.
async function load() {
  vi.resetModules();
  const { cacheLife } = await import('next/cache');
  const { getMobileStoreListings } = await import(
    './mobile-store-listings.server'
  );
  return { cacheLife: vi.mocked(cacheLife), getMobileStoreListings };
}

beforeEach(() => {
  read.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(Date, 'now').mockReturnValue(START);
});
afterEach(() => vi.restoreAllMocks());

describe('mobile store listings', () => {
  it('caches settings that were read for five minutes', async () => {
    const { cacheLife, getMobileStoreListings } = await load();
    read.mockResolvedValue(policies(testflight));
    expect((await getMobileStoreListings()).ios.betaUrl).toBe(testflight);
    expect(cacheLife).toHaveBeenCalledExactlyOnceWith({
      stale: 300,
      revalidate: 300,
      expire: 3600,
    });
  });

  it('retries a failed read soon and guesses no iPhone link', async () => {
    const { cacheLife, getMobileStoreListings } = await load();
    read.mockRejectedValue(new Error('offline'));
    expect(await getMobileStoreListings()).toEqual({
      ios: { store: null, betaUrl: null },
      android: { store: null, betaUrl: testing },
    });
    expect(cacheLife).toHaveBeenCalledExactlyOnceWith({
      stale: 30,
      revalidate: 30,
      expire: 60,
    });
  });

  it('keeps the last link for an hour while newer reads fail', async () => {
    const { cacheLife, getMobileStoreListings } = await load();
    read.mockResolvedValueOnce(policies(testflight));
    await getMobileStoreListings();
    read.mockRejectedValue(new Error('offline'));

    vi.mocked(Date.now).mockReturnValue(START + HOUR - 1);
    expect((await getMobileStoreListings()).ios.betaUrl).toBe(testflight);
    expect(cacheLife).toHaveBeenLastCalledWith(
      expect.objectContaining({ revalidate: 30 })
    );
    // Using it again does not make it last longer.
    vi.mocked(Date.now).mockReturnValue(START + HOUR);
    expect((await getMobileStoreListings()).ios.betaUrl).toBeNull();
  });

  it('does not bring back a link that was removed', async () => {
    const { getMobileStoreListings } = await load();
    read.mockResolvedValueOnce(policies(testflight));
    await getMobileStoreListings();
    read.mockResolvedValueOnce(policies(null));
    expect((await getMobileStoreListings()).ios.betaUrl).toBeNull();
    read.mockRejectedValue(new Error('offline'));
    expect((await getMobileStoreListings()).ios.betaUrl).toBeNull();
  });
});
