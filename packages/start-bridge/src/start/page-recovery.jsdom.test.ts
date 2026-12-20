// @vitest-environment jsdom
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import { expect, it } from 'vitest';
import { pageLifetime } from './page-lifetime';
import { createBridgePageRoute } from './page-route';

it.each(['no prior label', 'no returned label'])(
  'uses the document when retired with %s',
  async (kind) => {
    const lifetime = pageLifetime();
    const scoped = {
      pattern: '/history',
      head: { meta: [], links: [] },
      html: {},
      body: {},
      content: 'private',
      scope: { session: 'first', workspace: 'alpha' },
      generation: lifetime.snapshot(),
    };
    if (kind === 'no returned label') lifetime.commit(scoped);
    const route = createBridgePageRoute({
      load: async () =>
        kind === 'no prior label' ? scoped : { ...scoped, scope: undefined },
    });
    announceSessionEnding();
    await Promise.resolve();
    const location = { href: '/history?tab=week', pathname: '/history' };
    await expect(route.loader.handler({ location })).rejects.toMatchObject({
      options: {
        href: window.location.origin + location.href,
        reloadDocument: true,
      },
    });
  }
);
