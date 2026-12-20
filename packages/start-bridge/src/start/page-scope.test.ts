import { describe, expect, it } from 'vitest';
import { withBridgeRequest } from '../server/request-context';
import { resolveBridgePage } from './page-render';

describe('server page partitions', () => {
  const load = (cookie: string, href = '/alpha/timer') =>
    withBridgeRequest(
      new Request('https://track.test/', { headers: { cookie } }),
      async () => {
        const result = await resolveBridgePage({
          href,
          pages: [
            {
              pattern: '/[wsId]/timer',
              file: 'timer',
              defaults: { locale: 'en' },
            },
          ],
          modules: {
            timer: {
              page: async () => ({ default: async () => 'timer' }),
              layouts: [],
            },
          },
        });
        return result?.scope;
      }
    );

  it.each([
    'tuturuuu_app_session',
    'tuturuuu_web_app_session',
    'sb-demo-auth-token.1',
  ])(
    'partitions concurrent requests by %s without exposing credentials',
    async (name) => {
      const cookie = name + '=synthetic-private-value';
      const [a, b, same, outside, signedOut] = await Promise.all([
        load(cookie),
        load(name + '=replacement'),
        load(cookie + '; NEXT_LOCALE=vi'),
        load(cookie, '/vi/beta/timer'),
        load(''),
      ]);
      expect(a?.session).toMatch(/^[a-f0-9]{64}$/u);
      expect(a?.session).not.toBe(b?.session);
      expect(a?.session).not.toBe(signedOut?.session);
      expect(a).toEqual(same);
      expect(a?.workspace).toBe('alpha');
      expect(outside).toEqual({ session: a?.session, workspace: 'beta' });
    }
  );
});
