// @vitest-environment node
import { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const guard = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: guard,
}));

beforeEach(() => {
  guard.mockReset().mockResolvedValue(null);
});

it.each([
  ['/api/v1/workspaces', 'web'],
  ['/api/build-info', 'local'],
  ['/api//build-info', 'local'],
  ['/api/build-info//', 'local'],
])('verifies assurance for %s with authority %s', async (path, authority) => {
  const { proxy } = await import('./proxy');
  await proxy(
    new NextRequest(`https://tools.tuturuuu.com${path}`, {
      headers: { authorization: 'Bearer synthetic-session' },
    })
  );
  expect(guard).toHaveBeenCalledTimes(1);
  expect(guard.mock.calls[0]?.[1]).toMatchObject({
    assuranceAuthority: authority,
  });
});
