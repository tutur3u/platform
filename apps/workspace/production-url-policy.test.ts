import { afterEach, describe, expect, it, vi } from 'vitest';
import policies from '../../packages/utils/src/seo-policy.json';
import { deploymentProfile } from './cloudflare/deployment-profile.mjs';
import { resolveAuthRedirectOrigin } from './src/app/[locale]/(auth)/login/auth-redirect-origin';
import { buildAppRedirectUrl } from './src/lib/workspace-home-redirect';
import config from './start-bridge.config';

const apex = 'https://tuturuuu.com';
const subdomain = 'https://workspace.tuturuuu.com';
const mount = '/workspace';
const { vars } = deploymentProfile('production');

afterEach(() => vi.unstubAllEnvs());

describe('Workspace production URL policy', () => {
  it.each([
    [subdomain, ''],
    [apex, mount],
  ])('keeps links on the request host and mount for %s', (origin, basePath) => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', apex + mount);
    const current = Object.assign(new URL(origin + basePath), { basePath });
    expect(buildAppRedirectUrl(current, '/personal').href).toBe(
      origin + basePath + '/personal'
    );
  });

  it('prefers the configured Web origin over the app and default', () => {
    const web = 'https://web.example.test';
    expect(
      resolveAuthRedirectOrigin({
        currentOrigin: subdomain,
        env: {
          NODE_ENV: 'production',
          NEXT_PUBLIC_APP_URL: 'https://app.example.test',
          NEXT_PUBLIC_WEB_APP_URL: web,
        },
      })
    ).toBe(web);
  });

  it('applies the Worker flag even on an otherwise public route', async () => {
    vi.stubEnv('TUTURUUU_NOINDEX', '0');
    const robots = async (flag: string) => {
      const env = { INTERNAL_WEB_API_ORIGIN: apex, TUTURUUU_NOINDEX: flag };
      const response = await config.wrapResponse?.(new Response('page'), {
        request: new Request(apex + '/demo'),
        env,
        seoPolicy: { origin: apex, publicPaths: ['demo'], publicPatterns: [] },
      });
      return response?.headers.get('x-robots-tag');
    };
    expect(await robots('0')).toBeNull();
    expect(await robots(vars.TUTURUUU_NOINDEX)).toMatch(/\bnoindex\b/iu);
  });

  it.each([subdomain, apex + mount])(
    'uses central sign-in with the public app URL %s',
    (appUrl) => {
      expect(
        resolveAuthRedirectOrigin({
          currentOrigin: subdomain,
          env: {
            NODE_ENV: 'production',
            NEXT_PUBLIC_APP_URL: appUrl,
            NEXT_PUBLIC_WEB_APP_URL: apex,
          },
        })
      ).toBe(apex);
    }
  );

  it.each([subdomain, apex + mount])(
    'keeps private pages out of search at %s despite the build flag',
    async (url) => {
      vi.stubEnv('TUTURUUU_NOINDEX', '0');
      expect(vars.TUTURUUU_NOINDEX).toBe('1');
      const response = await config.wrapResponse?.(new Response('page'), {
        request: new Request(url + '/login'),
        env: { ...vars, INTERNAL_WEB_API_ORIGIN: apex },
        seoPolicy: policies.workspace,
      });
      expect(response?.headers.get('x-robots-tag')).toMatch(/\bnoindex\b/iu);
    }
  );
});
