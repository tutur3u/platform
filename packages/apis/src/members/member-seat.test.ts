import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revokeSeatFromMember } from './member-seat';

type Row = { polar_subscription_id: string | null; product_id: string | null };

const products = [
  { id: 'free', pricing_model: 'free' },
  { id: 'seats', pricing_model: 'seat_based' },
  { id: 'seats-old', pricing_model: 'seat_based' },
];

function setup(rows: Row[], error: { code: string } | null = null) {
  const statuses = vi.fn(async () => ({ data: error ? null : rows, error }));
  const supabase = {
    from: () => ({ select: () => ({ eq: () => ({ in: statuses }) }) }),
    schema: () => ({
      from: () => ({
        select: () => ({ in: async () => ({ data: products, error: null }) }),
      }),
    }),
  };
  const revokeSeat = vi.fn(async () => ({}));
  const listSeats = vi.fn(
    async ({ subscriptionId }: { subscriptionId: string }) => ({
      seats: [
        { customerId: 'someone-else', id: `${subscriptionId}:other` },
        { customerId: 'customer-1', id: `${subscriptionId}:mine` },
      ],
    })
  );
  const polar = vi.fn(() => ({
    customers: { getExternal: vi.fn(async () => ({ id: 'customer-1' })) },
    customerSeats: { listSeats, revokeSeat },
  }));
  const run = () =>
    revokeSeatFromMember(polar as never, supabase as never, 'ws', 'user-1');
  return { listSeats, polar, revokeSeat, run, statuses };
}

const free = { polar_subscription_id: 'sub-free', product_id: 'free' };
const seats = { polar_subscription_id: 'sub-seats', product_id: 'seats' };

describe('revokeSeatFromMember', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it.each([
    ['newer', [free, seats]],
    ['older', [seats, free]],
  ])('frees the paid seat beside a %s free plan', async (_name, rows) => {
    const { revokeSeat, run, statuses } = setup(rows);
    await run();
    expect(revokeSeat).toHaveBeenCalledExactlyOnceWith({
      seatId: 'sub-seats:mine',
    });
    expect(statuses).toHaveBeenCalledWith('status', [
      'active',
      'trialing',
      'past_due',
    ]);
  });

  it('frees a seat in each seat-based plan, also when one of them fails', async () => {
    const { listSeats, revokeSeat, run } = setup([
      { polar_subscription_id: 'sub-old', product_id: 'seats-old' },
      seats,
    ]);
    listSeats.mockRejectedValueOnce(new Error('provider unavailable'));
    await run();
    expect(revokeSeat).toHaveBeenCalledExactlyOnceWith({
      seatId: 'sub-seats:mine',
    });
  });

  it.each([
    ['without a plan', []],
    ['on a free plan', [free]],
  ])('does not ask the provider for a workspace %s', async (_name, rows) => {
    const { polar, run } = setup(rows);
    await run();
    expect(polar).not.toHaveBeenCalled();
  });

  it('never fails the removal', async () => {
    const unread = setup([seats], { code: '57014' });
    await expect(unread.run()).resolves.toBeUndefined();
    expect(unread.polar).not.toHaveBeenCalled();

    const unavailable = setup([seats]);
    unavailable.polar.mockImplementationOnce(() => {
      throw new Error('not configured');
    });
    await expect(unavailable.run()).resolves.toBeUndefined();
    expect(unavailable.polar).toHaveBeenCalledOnce();
    expect(unavailable.revokeSeat).not.toHaveBeenCalled();
  });
});
