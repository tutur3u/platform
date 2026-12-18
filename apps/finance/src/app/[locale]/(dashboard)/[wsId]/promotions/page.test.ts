import { afterEach, describe, expect, it, vi } from 'vitest';

class RedirectSignal extends Error {
  constructor(
    readonly url: string,
    readonly permanent: boolean
  ) {
    super(`redirect:${url}`);
  }
}

vi.mock('next/navigation', () => ({
  permanentRedirect: (url: string) => {
    throw new RedirectSignal(url, true);
  },
  redirect: (url: string) => {
    throw new RedirectSignal(url, false);
  },
}));

import Page from './page';

async function redirectOf(
  wsId: string,
  searchParams: Record<string, string | string[] | undefined> = {}
) {
  try {
    await Page({
      params: Promise.resolve({ wsId }),
      searchParams: Promise.resolve(searchParams),
    });
  } catch (error) {
    if (error instanceof RedirectSignal) return error;
    throw error;
  }
  throw new Error('expected the promotions page to redirect');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Finance promotions route', () => {
  it('permanently redirects to Inventory promotions on the subdomain', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');

    const signal = await redirectOf('personal');

    expect(signal.permanent).toBe(true);
    expect(signal.url).toBe(
      'https://inventory.tuturuuu.com/personal/promotions'
    );
  });

  it('follows the shared-origin Inventory mount when it is active', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'finance,inventory');

    const signal = await redirectOf('8a3c5d2e-0000-4000-8000-000000000001');

    expect(signal.url).toBe(
      'https://tuturuuu.com/inventory/8a3c5d2e-0000-4000-8000-000000000001/promotions'
    );
  });

  it('keeps the query string and encodes the workspace segment', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');

    const signal = await redirectOf('a/../b?x', {
      q: 'spring',
      tag: ['a', 'b'],
    });
    const url = new URL(signal.url);

    expect(url.origin).toBe('https://inventory.tuturuuu.com');
    expect(url.pathname).toBe('/a%2F..%2Fb%3Fx/promotions');
    expect(url.searchParams.get('q')).toBe('spring');
    expect(url.searchParams.getAll('tag')).toEqual(['a', 'b']);
  });

  it('ignores an Inventory override that points at another registered app', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
    vi.stubEnv('INVENTORY_APP_URL', 'https://finance.tuturuuu.com');

    const signal = await redirectOf('personal');

    expect(new URL(signal.url).origin).toBe('https://inventory.tuturuuu.com');
  });

  it.each([
    'http://inventory.tuturuuu.com',
    'https://user:secret@inventory.tuturuuu.com',
    'https://inventory-staging.example.com',
  ])(
    'ignores the untrusted Inventory override %s in production',
    async (override) => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
      vi.stubEnv('INVENTORY_APP_URL', override);

      const signal = await redirectOf('personal');

      expect(signal.url).toBe(
        'https://inventory.tuturuuu.com/personal/promotions'
      );
    }
  );
});
