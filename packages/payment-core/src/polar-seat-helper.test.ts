import type { Polar } from '@tuturuuu/payment/polar';
import { PolarError } from '@tuturuuu/payment/polar/errors';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { describe, expect, it, vi } from 'vitest';
import { assignSeatToMember, revokeSeatFromMember } from './polar-seat-helper';

function client(subscription: unknown, product: unknown) {
  const query = (result: unknown) => {
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      in: vi.fn(() => builder),
      maybeSingle: vi.fn(async () => result),
    };
    return builder;
  };
  return {
    from: () => query(subscription),
    schema: () => ({ from: () => query(product) }),
  } as unknown as TypedSupabaseClient;
}

describe('seat assignment accounting failures', () => {
  it('reports subscription verification failure when required', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(
        revokeSeatFromMember(
          {} as Polar,
          client({ data: null, error: { message: 'unavailable' } }, undefined),
          'workspace',
          'user',
          { throwOnFailure: true }
        )
      ).rejects.toThrow('Seat subscription could not be verified');
    } finally {
      log.mockRestore();
    }
  });
  it('keeps seat revocation best-effort when subscription verification fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(
        revokeSeatFromMember(
          {} as Polar,
          client({ data: null, error: { message: 'unavailable' } }, undefined),
          'workspace',
          'user'
        )
      ).resolves.toBeUndefined();
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
  it.each([
    [{ data: null, error: { message: 'unavailable' } }, undefined],
    [
      {
        data: { product_id: 'product', polar_subscription_id: 'subscription' },
        error: null,
      },
      { data: null, error: { message: 'unavailable' } },
    ],
    [
      {
        data: { product_id: 'product', polar_subscription_id: null },
        error: null,
      },
      { data: { pricing_model: 'seat_based' }, error: null },
    ],
  ])(
    'does not treat unknown billing state as a seat-free subscription',
    async (subscription, product) => {
      const assignSeat = vi.fn();
      const polar = { customerSeats: { assignSeat } } as unknown as Polar;
      await expect(
        assignSeatToMember(
          polar,
          client(subscription, product),
          'workspace',
          'user'
        )
      ).rejects.toThrow();
      expect(assignSeat).not.toHaveBeenCalled();
    }
  );

  it('allows a verified workspace without an active subscription to use its existing policy', async () => {
    await expect(
      assignSeatToMember(
        {} as Polar,
        client({ data: null, error: null }, undefined),
        'workspace',
        'user'
      )
    ).resolves.toEqual({ required: false });
  });
});

describe('terminal seat cleanup states', () => {
  const active = () =>
    client(
      {
        data: { product_id: 'product', polar_subscription_id: 'subscription' },
        error: null,
      },
      { data: { pricing_model: 'seat_based' }, error: null }
    );
  const httpError = (status: number) =>
    new PolarError('provider response', {
      response: new Response('', { status }),
      request: new Request('https://example.test'),
      body: '',
    });

  it.each(['missing customer', 'revoked seat', 'seat removed concurrently'])(
    'accepts %s with throwOnFailure',
    async (state) => {
      const getExternal = vi.fn().mockResolvedValue({ id: 'customer' });
      const revokeSeat = vi.fn().mockResolvedValue({});
      if (state === 'missing customer')
        getExternal.mockRejectedValue(httpError(404));
      if (state === 'seat removed concurrently')
        revokeSeat.mockRejectedValue(httpError(404));
      const listSeats = vi.fn().mockResolvedValue({
        seats: [
          {
            id: 'seat',
            customerId: 'customer',
            status: state === 'revoked seat' ? 'revoked' : 'claimed',
          },
        ],
      });
      const polar = {
        customers: { getExternal },
        customerSeats: { listSeats, revokeSeat },
      } as unknown as Polar;
      await expect(
        revokeSeatFromMember(polar, active(), 'workspace', 'user', {
          throwOnFailure: true,
        })
      ).resolves.toBeUndefined();
      if (state === 'missing customer')
        expect(listSeats).not.toHaveBeenCalled();
      if (state !== 'seat removed concurrently')
        expect(revokeSeat).not.toHaveBeenCalled();
    }
  );

  it.each([
    httpError(503),
    new TypeError('network failure'),
    new Error('timeout'),
  ])('propagates real provider failures', async (error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const polar = {
        customers: { getExternal: vi.fn().mockRejectedValue(error) },
      } as unknown as Polar;
      await expect(
        revokeSeatFromMember(polar, active(), 'workspace', 'user', {
          throwOnFailure: true,
        })
      ).rejects.toBe(error);
    } finally {
      log.mockRestore();
    }
  });
});

describe('refused seat assignment', () => {
  it('returns a fixed message and logs only error codes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const refusal = Object.assign(new Error('refused person@example.com'), {
        statusCode: 422,
      });
      const polar = {
        customers: { getExternal: vi.fn(async () => ({ id: 'customer' })) },
        customerSeats: { assignSeat: vi.fn().mockRejectedValue(refusal) },
      } as unknown as Polar;
      await expect(
        assignSeatToMember(
          polar,
          client(
            {
              data: {
                polar_subscription_id: 'subscription',
                product_id: 'product',
              },
              error: null,
            },
            { data: { pricing_model: 'seat_based' }, error: null }
          ),
          'workspace',
          'user'
        )
      ).resolves.toEqual({
        error: 'A seat could not be assigned.',
        required: true,
        success: false,
      });
      expect(log).toHaveBeenCalledWith(
        'Failed to assign Polar seat:',
        expect.objectContaining({ status: '422' })
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain('example.com');
    } finally {
      vi.restoreAllMocks();
    }
  });
});
