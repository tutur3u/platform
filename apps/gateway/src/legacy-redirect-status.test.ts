import { describe, expect, it, vi } from 'vitest';
import { handleSubdomainRedirect } from './subdomain-redirect';

function setup(app: string) {
  const fetch = vi.fn(
    async (request: Request) =>
      new Response(`app ${new URL(request.url).href}`, { status: 200 })
  );
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: app,
      [`APP_${app.toUpperCase()}`]: { fetch },
    },
  };
}

const navigation = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html',
};

describe('legacy redirect status', () => {
  it.each([
    ['chat', '307', 307],
    ['chat', '301', 301],
    ['cms', undefined, 307],
    ['pay', undefined, 307],
    ['pay', '301', 301],
    ['mail', undefined, 301],
  ])(
    'answers %s navigations with its configured status (%s)',
    async (app, configured, status) => {
      const { env, fetch } = setup(app);
      const settings = configured
        ? {
            ...env,
            [`${app.toUpperCase()}_LEGACY_REDIRECT_STATUS`]: configured,
          }
        : env;
      const response = await handleSubdomainRedirect(
        new Request(`https://${app}.tuturuuu.com/vi/ws/x?a=1&a=2`, {
          headers: navigation,
        }),
        settings
      );
      expect(response.status).toBe(status);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/${app}/vi/ws/x?a=1&a=2`
      );
      expect(fetch).not.toHaveBeenCalled();

      for (const request of [
        new Request(`https://${app}.tuturuuu.com/api/build-info`, {
          headers: navigation,
        }),
        new Request(`https://${app}.tuturuuu.com/vi/ws/x`, {
          method: 'POST',
          headers: navigation,
        }),
      ]) {
        const passthrough = await handleSubdomainRedirect(request, settings);
        expect(passthrough.status).toBe(200);
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    }
  );
});
