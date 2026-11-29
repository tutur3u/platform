import { describe, expect, it, vi } from 'vitest';
import { fetchGatewayCatalog } from './gateway-catalog-source';
import { runGatewayCatalogSync } from './gateway-catalog-sync';

const runId = '852d7fa5-0770-4ca5-a227-faea84274610';
const fixture = {
  id: 'google/gemini-embedding-2',
  name: 'Embedding',
  owned_by: 'google',
  type: 'embedding',
  max_tokens: 2048,
  pricing: { input: '0.0000001', input_tiers: [{ min: 0, cost: '0.0000001' }] },
};
const snapshot = (...data: unknown[]) =>
  Response.json({ object: 'list', data });

describe('Vercel catalog snapshot', () => {
  it('maps prices and metadata without sending admin-owned fields', async () => {
    const source = vi.fn(async () =>
      snapshot({ ...fixture, is_enabled: true })
    );
    const rows = await fetchGatewayCatalog({
      fetch: source,
      apiKey: 'fixture',
    });
    expect(source).toHaveBeenCalledWith(
      'https://ai-gateway.vercel.sh/v1/models',
      expect.objectContaining({
        redirect: 'error',
        headers: { Authorization: 'Bearer fixture' },
      })
    );
    expect(rows).toMatchObject([
      {
        id: fixture.id,
        input_price_per_token: 0.0000001,
        max_tokens: 3072,
        pricing_raw: fixture.pricing,
      },
    ]);
    expect(rows[0]).not.toHaveProperty('is_enabled');
  });

  it.each([
    [],
    [fixture, fixture],
    [{ ...fixture, pricing: { input: '1invalid' } }],
    Array.from({ length: 1501 }, (_, index) => ({
      ...fixture,
      id: `test/${index}`,
    })),
    [{ ...fixture, description: 'x'.repeat(2 * 1024 * 1024) }],
  ])(
    'rejects incomplete or invalid input without retrying or applying',
    async (...data) => {
      const source = vi.fn(async () => snapshot(...data));
      const call = vi.fn(async ({ p_action }) =>
        p_action === 'begin' ? { status: 'ready', runId } : { status: 'failed' }
      );
      expect(await runGatewayCatalogSync({ call, fetch: source })).toEqual({
        status: 'failed',
      });
      expect(source).toHaveBeenCalledTimes(1);
      expect(call.mock.calls.map(([body]) => body.p_action)).toEqual([
        'begin',
        'failed',
      ]);
    }
  );

  it('refuses a paginated response before it could mark missing models', async () => {
    await expect(
      fetchGatewayCatalog({
        fetch: async () =>
          Response.json({ object: 'list', has_more: true, data: [fixture] }),
      })
    ).rejects.toThrow('Gateway catalog request failed');
  });
});

describe('catalog sync orchestration', () => {
  it('stops without calling Vercel when the durable switch is closed', async () => {
    const source = vi.fn();
    const call = vi.fn(async () => ({ status: 'stopped' }));
    expect(await runGatewayCatalogSync({ call, fetch: source })).toMatchObject({
      status: 'stopped',
    });
    expect(source).not.toHaveBeenCalled();
  });

  it('rechecks the lease before retrying, and stops when the fence is revoked', async () => {
    const source = vi.fn(async () => new Response(null, { status: 503 }));
    const call = vi.fn(async ({ p_action }) =>
      p_action === 'begin' ? { status: 'ready', runId } : { status: 'stale' }
    );
    expect(await runGatewayCatalogSync({ call, fetch: source })).toMatchObject({
      status: 'stopped',
    });
    expect(source).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.map(([body]) => body.p_action)).toEqual([
      'begin',
      'check',
    ]);
  });

  it('uses exactly two upstream attempts and one apply', async () => {
    const source = vi
      .fn(async () => snapshot(fixture))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    const call = vi.fn(async ({ p_action }) =>
      p_action === 'apply'
        ? { status: 'succeeded', synced: 1 }
        : { status: 'ready', runId }
    );
    expect(await runGatewayCatalogSync({ call, fetch: source })).toMatchObject({
      status: 'succeeded',
      synced: 1,
    });
    expect(source).toHaveBeenCalledTimes(2);
    expect(call.mock.calls.map(([body]) => body.p_action)).toEqual([
      'begin',
      'check',
      'apply',
    ]);
  });

  it.each(['unavailable', 'stale', 'failed'] as const)(
    'reports an ambiguous apply according to the failure receipt (%s)',
    async (failureReceipt) => {
      const call = vi.fn(async ({ p_action }) => {
        if (p_action === 'begin') return { status: 'ready', runId };
        if (p_action === 'failed' && failureReceipt !== 'unavailable')
          return { status: failureReceipt };
        throw new Error('RPC response lost');
      });

      expect(
        await runGatewayCatalogSync({
          call,
          fetch: async () => snapshot(fixture),
        })
      ).toMatchObject({
        status: failureReceipt === 'failed' ? 'failed' : 'unknown',
      });
      expect(call.mock.calls.map(([body]) => body.p_action)).toEqual([
        'begin',
        'apply',
        'failed',
      ]);
    }
  );

  it('leaves the DB RPC in preview mode throughout a dry run', async () => {
    const call = vi.fn(async ({ p_action }) =>
      p_action === 'begin'
        ? { status: 'ready' }
        : { status: 'succeeded', dryRun: true }
    );
    expect(
      await runGatewayCatalogSync({
        call,
        dryRun: true,
        fetch: async () => snapshot(fixture),
      })
    ).toMatchObject({ status: 'succeeded', dryRun: true });
    expect(call.mock.calls.map(([body]) => body)).toEqual([
      expect.objectContaining({ p_action: 'begin', p_dry_run: true }),
      expect.objectContaining({
        p_action: 'apply',
        p_dry_run: true,
        p_run: undefined,
      }),
    ]);
  });
});
