import { MEET_QA_OPERATOR_VERIFY_PATH } from '@tuturuuu/utils/meet-qa-operator-contract';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withWebProxyGuards } from './web-proxy-guards';

const configureWebIdentityAbuseGuard = vi.hoisted(() => vi.fn());

vi.mock('./web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard,
}));
vi.mock('./office/office-page-gate', () => ({
  guardOfficePage: (_request: NextRequest, response: NextResponse) => response,
}));

describe('Meet service route proxy admission', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    configureWebIdentityAbuseGuard.mockClear();
  });

  it('delegates only the exact verifier to the route handler', async () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_STAGING', '0');
    const ordinaryProxy = vi.fn(async () => NextResponse.next());
    const proxy = withWebProxyGuards(ordinaryProxy);
    const request = new NextRequest(
      `https://tuturuuu.com${MEET_QA_OPERATOR_VERIFY_PATH}`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer service-fixture' },
        body: 'token-fixture',
      }
    );
    const response = await proxy(request);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(ordinaryProxy).not.toHaveBeenCalled();
    expect(configureWebIdentityAbuseGuard).not.toHaveBeenCalled();
    expect(await request.text()).toBe('token-fixture');

    const sibling = new NextRequest(
      `https://tuturuuu.com${MEET_QA_OPERATOR_VERIFY_PATH}-other`,
      { method: 'POST' }
    );
    await proxy(sibling);
    expect(configureWebIdentityAbuseGuard).toHaveBeenCalledOnce();
    expect(ordinaryProxy).toHaveBeenCalledWith(sibling);
  });

  it('still requires the origin proof on staging', async () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_STAGING', '1');
    const ordinaryProxy = vi.fn(async () => NextResponse.next());
    const proxy = withWebProxyGuards(ordinaryProxy);
    const request = new NextRequest(
      `https://tuturuuu.com${MEET_QA_OPERATOR_VERIFY_PATH}`,
      { method: 'POST' }
    );
    const response = await proxy(request);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(configureWebIdentityAbuseGuard).not.toHaveBeenCalled();
    expect(ordinaryProxy).not.toHaveBeenCalled();
  });
});
