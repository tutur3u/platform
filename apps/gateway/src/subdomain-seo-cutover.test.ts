import { expect, it, vi } from 'vitest';
import redirectWorker from './subdomain-redirect-worker';

it.each([
  ['forms', '/f/public', '/forms/f/public'],
  ['git', '/tutur3u/platform', '/git/tutur3u/platform'],
])(
  'switches the %s legacy canonical and robots together with the 301',
  async (app, path, apexPath) => {
    const host = `${app}.tuturuuu.com`;
    const legacy = `https://${host}${path}`;
    const binding = vi.fn(() =>
      Promise.resolve(
        new Response(`<link rel="canonical" href="${legacy}">`, {
          headers: { 'Content-Type': 'text/html' },
        })
      )
    );
    const env = { [`APP_${app.toUpperCase()}`]: { fetch: binding } };
    const navigation = new Request(legacy, {
      headers: { Accept: 'text/html' },
    });
    const passthrough = await redirectWorker.fetch(navigation, env);
    expect(passthrough.status).toBe(200);
    expect(passthrough.headers.get('X-Robots-Tag')).toBeNull();
    expect(await passthrough.text()).toContain(legacy);
    expect(binding).toHaveBeenCalledExactlyOnceWith(navigation);

    const activated = { ...env, SUBDOMAIN_REDIRECT_APPS: app };
    const redirect = await redirectWorker.fetch(navigation, activated);
    const apex = `https://tuturuuu.com${apexPath}`;
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('Location')).toBe(apex);
    expect(redirect.headers.get('Link')).toBe(`<${apex}>; rel="canonical"`);
    expect(redirect.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(binding).toHaveBeenCalledTimes(1);
  }
);
