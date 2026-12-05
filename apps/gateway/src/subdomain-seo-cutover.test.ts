import { expect, it, vi } from 'vitest';
import redirectWorker from './subdomain-redirect-worker';

it.each([
  ['forms', '/f/public'],
  ['git', '/tutur3u/platform'],
])(
  'defers %s legacy navigation to its app cutover state',
  async (app, path) => {
    const legacy = `https://${app}.tuturuuu.com${path}`;
    const apex = `https://tuturuuu.com/${app}${path}`;
    for (const listed of [false, true]) {
      for (const active of [false, true]) {
        const appResponse = active
          ? new Response(null, {
              status: 301,
              headers: {
                Location: apex,
                Link: `<${apex}>; rel="canonical"`,
                'X-Robots-Tag': 'noindex, nofollow',
              },
            })
          : new Response(`<link rel="canonical" href="${legacy}">`);
        const binding = vi.fn(async () => appResponse);
        const request = new Request(legacy, {
          headers: { Accept: 'text/html' },
        });
        const reply = await redirectWorker.fetch(request, {
          [`APP_${app.toUpperCase()}`]: { fetch: binding },
          SUBDOMAIN_REDIRECT_APPS: listed ? app : '',
        });
        expect(binding).toHaveBeenCalledExactlyOnceWith(request);
        expect(reply.status).toBe(active ? 301 : 200);
        expect(reply.headers.get('Link')).toBe(appResponse.headers.get('Link'));
        expect(reply.headers.get('X-Robots-Tag')).toBe(
          appResponse.headers.get('X-Robots-Tag')
        );
      }
    }
  }
);
