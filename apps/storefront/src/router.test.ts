import { createRootRoute, createRoute } from '@tanstack/react-router';
import {
  parseBridgeSearch,
  stringifyBridgeSearch,
} from '@tuturuuu/start-bridge/start/page-route';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./routeTree.gen', () => {
  const root = createRootRoute();
  const splat = createRoute({ getParentRoute: () => root, path: '$' });
  return { routeTree: root.addChildren([splat]) };
});

const { getRouter } = await import('./router');

describe('Storefront getRouter raw-query search wiring', () => {
  it('configures parseBridgeSearch and stringifyBridgeSearch so raw query bytes survive router state', () => {
    const router = getRouter();
    expect(router.options.parseSearch).toBe(parseBridgeSearch);
    expect(router.options.stringifySearch).toBe(stringifyBridgeSearch);

    const loc10 = router.buildLocation({ href: '/login?refresh=1.0' } as never);
    const loc1 = router.buildLocation({ href: '/login?refresh=1' } as never);
    expect(loc10.searchStr).toBe('?refresh=1.0');
    expect(loc1.searchStr).toBe('?refresh=1');
    expect(loc10.href).not.toBe(loc1.href);
  });
});
