import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send, mfaAge } = vi.hoisted(() => ({
  send: vi.fn(),
  mfaAge: { seconds: 0 },
}));
vi.mock('../config', () => ({
  readCliConfig: async () => ({
    baseUrl: 'https://tuturuuu.com',
    session: {
      accessToken: `ttr_app_header.${Buffer.from(
        JSON.stringify({
          mfa: { verifiedAt: Math.floor(Date.now() / 1000) - mfaAge.seconds },
        })
      ).toString('base64url')}.signature`,
      refreshToken: 'fixture-refresh',
    },
  }),
}));
vi.mock('../account-group', () => ({
  getClient: () => ({ getClientOptions: () => ({ fetch: send }) }),
}));

import { runIpOperator } from './ip';

describe('ttr infra IP operator', () => {
  beforeEach(() => {
    send.mockReset();
    mfaAge.seconds = 0;
  });

  it('sends one hosted mounted request and refuses redirects', async () => {
    send.mockResolvedValue(Response.json({ blocked: false }));
    const write = vi.fn();
    await runIpOperator(
      ['ip', 'unblock', '203.0.113.10'],
      new Map([
        ['reason', 'Fixed prober'],
        ['json', true],
        ['yes', true],
      ]),
      write
    );
    expect(send).toHaveBeenCalledTimes(1);
    const [url, request] = send.mock.calls[0] ?? [];
    expect(url?.pathname).toBe('/admin/api/v1/infrastructure/blocked-ips');
    expect(request).toMatchObject({
      method: 'DELETE',
      redirect: 'error',
      body: JSON.stringify({
        ip_address: '203.0.113.10',
        reason: 'Fixed prober',
      }),
    });
    expect(write).toHaveBeenCalledWith('{"blocked":false}\n');
  });

  it.each([
    [404, 2],
    [403, 3],
  ])('maps HTTP %s to exit code %s', async (status, exitCode) => {
    send.mockResolvedValue(Response.json({}, { status }));
    await expect(
      runIpOperator(['ip', 'inspect', '203.0.113.10'], new Map(), vi.fn())
    ).rejects.toMatchObject({ exitCode });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    { code: 'IP_OPERATOR_MFA_REQUIRED' },
    { message: 'Recent MFA verification required. Sign in again.' },
  ])(
    'points an MFA denial to the browser challenge and CLI exchange',
    async (body) => {
      send.mockResolvedValue(Response.json(body, { status: 403 }));
      await expect(
        runIpOperator(['ip', 'inspect', '203.0.113.10'], new Map(), vi.fn())
      ).rejects.toMatchObject({
        code: 'IP_OPERATOR_MFA_REQUIRED',
        message: expect.stringMatching(
          /ttr auth step-up.*ttr login --fresh-mfa/u
        ),
      });
    }
  );

  it('returns a typed remedy before sending a write with stale MFA', async () => {
    mfaAge.seconds = 601;
    await expect(
      runIpOperator(
        ['ip', 'unblock', '203.0.113.10'],
        new Map<string, string | true>([
          ['reason', 'Fixed prober'],
          ['json', true],
          ['yes', true],
        ]),
        vi.fn()
      )
    ).rejects.toMatchObject({ code: 'IP_OPERATOR_MFA_REQUIRED' });
    expect(send).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation for JSON writes', async () => {
    await expect(
      runIpOperator(
        ['ip', 'unblock', '203.0.113.10'],
        new Map<string, string | true>([
          ['reason', 'Fixed prober'],
          ['json', true],
        ]),
        vi.fn()
      )
    ).rejects.toMatchObject({ code: 'IP_OPERATOR_CONFIRMATION_REQUIRED' });
    expect(send).not.toHaveBeenCalled();
  });

  it('reports partial batch failure and does not repeat addresses', async () => {
    send
      .mockResolvedValueOnce(
        Response.json({ blocked: false, operationId: 'audit-1' })
      )
      .mockResolvedValueOnce(Response.json({}, { status: 404 }));
    const write = vi.fn();
    await expect(
      runIpOperator(
        ['ip', 'unblock', '203.0.113.10', '2001:db8::10', '203.0.113.10'],
        new Map<string, string | true>([
          ['reason', 'Fixed prober'],
          ['yes', true],
        ]),
        write
      )
    ).resolves.toBe(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(write.mock.calls[0]?.[0])).toMatchObject({
      ok: false,
      results: [
        { ip: '203.0.113.10', ok: true, result: { operationId: 'audit-1' } },
        {
          ip: '2001:db8::10',
          ok: false,
          error: { code: 'IP_OPERATOR_NOT_FOUND' },
        },
      ],
    });
  });

  it('checks both egress addresses without sending credentials to the resolver', async () => {
    const probe = vi
      .fn()
      .mockResolvedValueOnce(new Response('203.0.113.10\n'))
      .mockResolvedValueOnce(new Response('2001:db8::10'));
    vi.stubGlobal('fetch', probe);
    send
      .mockResolvedValueOnce(Response.json({ count: 1, edgeComplete: true }))
      .mockResolvedValueOnce(Response.json({ count: 0, edgeComplete: false }));
    const write = vi.fn();
    await expect(runIpOperator(['ip', 'self'], new Map(), write)).resolves.toBe(
      5
    );
    expect(probe.mock.calls).toEqual([
      [
        'https://api.ipify.org',
        {
          credentials: 'omit',
          redirect: 'error',
          signal: expect.any(AbortSignal),
        },
      ],
      [
        'https://api6.ipify.org',
        {
          credentials: 'omit',
          redirect: 'error',
          signal: expect.any(AbortSignal),
        },
      ],
    ]);
    expect(send.mock.calls.map(([url]) => url.searchParams.get('ip'))).toEqual([
      '203.0.113.10',
      '2001:db8::10',
    ]);
    expect(JSON.parse(write.mock.calls[0]?.[0])).toMatchObject({
      results: [
        { ip: '203.0.113.10', blocked: true },
        { ip: '2001:db8::10', blocked: null },
      ],
    });
  });

  it('uses the discovered address and reports an unavailable family for self-unblock', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('203.0.113.10'))
        .mockRejectedValueOnce(new Error('No IPv6 route'))
    );
    send.mockResolvedValueOnce(Response.json({ blocked: false }));
    const write = vi.fn();
    await expect(
      runIpOperator(
        ['ip', 'unblock'],
        new Map<string, string | true>([
          ['reason', 'Fixed prober'],
          ['self', true],
          ['yes', true],
        ]),
        write
      )
    ).resolves.toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0]?.[1].body)).toMatchObject({
      ip_address: '203.0.113.10',
      reason: 'Fixed prober',
    });
    expect(JSON.parse(write.mock.calls[0]?.[0]).egress).toEqual([
      { family: 4, ip: '203.0.113.10' },
      { family: 6, ip: null },
    ]);
  });

  it('rejects a missing reason without reaching the API', async () => {
    await expect(
      runIpOperator(['ip', 'unblock', '203.0.113.10'], new Map(), vi.fn())
    ).rejects.toMatchObject({ exitCode: 1 });
    expect(send).not.toHaveBeenCalled();
  });
});
