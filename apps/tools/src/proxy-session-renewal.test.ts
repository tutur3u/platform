// @vitest-environment node
import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const order = vi.hoisted(() => [] as string[]);
const guard = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: guard,
}));
vi.mock('@tuturuuu/utils/required-mfa-api-session', () => ({
  guardBrowserApiSession: async (
    _request: NextRequest,
    check: () => Promise<NextResponse | null>
  ) => {
    order.push('renew');
    return (await check()) ?? NextResponse.next();
  },
}));

import { proxy } from './proxy';

beforeEach(() => {
  order.length = 0;
  guard.mockReset().mockImplementation(async () => {
    order.push('check');
    return null;
  });
});

it('renews the browser session before the account check', async () => {
  const response = await proxy(
    new NextRequest('https://tools.tuturuuu.com/api/build-info')
  );
  expect(response.status).toBe(200);
  expect(order).toEqual(['renew', 'check']);
});

it('returns the refusal of the account check', async () => {
  const refusal = NextResponse.json({ code: 'MFA_REQUIRED' }, { status: 403 });
  guard.mockResolvedValue(refusal);
  expect(
    await proxy(new NextRequest('https://tools.tuturuuu.com/api/build-info'))
  ).toBe(refusal);
});

it('leaves the renewal of forwarded paths to their owner', async () => {
  await proxy(new NextRequest('https://tools.tuturuuu.com/api/v1/workspaces'));
  expect(order).toEqual(['check']);
});
