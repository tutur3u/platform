import { describe, expect, it } from 'vitest';
import { withBridgeRequest } from '../server/request-context';
import { getRootParam, locale } from './root-params';

describe('next/root-params shim', () => {
  it('returns undefined outside a bridge request context', async () => {
    expect(await locale()).toBeUndefined();
    expect(await getRootParam('locale')).toBeUndefined();
  });

  it('prefers explicit rootParams over URL and header fallbacks', async () => {
    const result = await withBridgeRequest(
      {
        request: new Request('https://app.tuturuuu.com/en/dashboard', {
          headers: { 'x-next-intl-locale': 'en' },
        }),
        rootParams: { locale: 'vi', tenant: 'acme' },
      },
      async () => ({
        locale: await locale(),
        tenant: await getRootParam('tenant'),
      })
    );
    expect(result).toEqual({ locale: 'vi', tenant: 'acme' });
  });

  it('strips appBase before reading the locale segment and falls back to x-next-intl-locale', async () => {
    const fromMountedPath = await withBridgeRequest(
      {
        request: new Request('https://tuturuuu.com/finance/vi/transactions'),
        appBase: '/finance',
      },
      async () => locale()
    );
    expect(fromMountedPath).toBe('vi');

    const fromHeader = await withBridgeRequest(
      {
        request: new Request('https://tuturuuu.com/finance/transactions', {
          headers: { 'x-next-intl-locale': 'vi' },
        }),
        appBase: '/finance',
      },
      async () => locale()
    );
    expect(fromHeader).toBe('vi');
  });
});
