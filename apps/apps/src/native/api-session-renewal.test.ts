// @vitest-environment node
import {
  type NextRequest,
  NextResponse,
} from '@tuturuuu/start-bridge/next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const guard = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => Promise<Response | null>>()
);
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: guard,
}));
vi.mock('@tuturuuu/utils/required-mfa-api-session', () => ({
  guardBrowserApiSession: async (
    request: NextRequest,
    check: () => Promise<Response | null>
  ) => {
    request.cookies.set('sb-project-auth-token', 'new');
    const response = (await check()) ?? NextResponse.next();
    response.headers.append('set-cookie', 'sb-project-auth-token=new; Path=/');
    return response;
  },
}));

import { apiRequest } from './api.server';

const incoming = () =>
  new Request('https://apps.tuturuuu.com/api/v1/workspaces/other', {
    method: 'POST',
    body: '{"title":"exact"}',
    headers: { cookie: 'sb-project-auth-token=old' },
  });

beforeEach(() => {
  guard.mockReset().mockImplementation(async (request) => {
    expect(
      (request as NextRequest).cookies.get('sb-project-auth-token')?.value
    ).toBe('new');
    return null;
  });
});

it('checks and forwards the renewed session, and returns it to the browser', async () => {
  const upstream = vi.fn<typeof fetch>(async (input) => {
    const request = new Request(input);
    expect(request.headers.get('cookie')).toBe('sb-project-auth-token=new');
    expect(await request.text()).toBe('{"title":"exact"}');
    return new Response('created', {
      status: 201,
      headers: { 'set-cookie': 'a=1; Path=/' },
    });
  });
  const response = await apiRequest(
    incoming(),
    'https://tuturuuu.com',
    upstream
  );
  expect(guard).toHaveBeenCalledTimes(1);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(response.status).toBe(201);
  expect(await response.text()).toBe('created');
  expect(response.headers.getSetCookie()).toEqual([
    'a=1; Path=/',
    'sb-project-auth-token=new; Path=/',
  ]);
});

it('returns a refusal with the renewed session and contacts no owner', async () => {
  guard.mockResolvedValue(new Response('denied', { status: 403 }));
  const upstream = vi.fn<typeof fetch>();
  const response = await apiRequest(
    incoming(),
    'https://tuturuuu.com',
    upstream
  );
  expect(response.status).toBe(403);
  expect(response.headers.getSetCookie()).toEqual([
    'sb-project-auth-token=new; Path=/',
  ]);
  expect(upstream).not.toHaveBeenCalled();
});
