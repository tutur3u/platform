import { describe, expect, it, vi } from 'vitest';
import {
  canCreateInvitation,
  enforceSeatLimit,
  getEffectiveAvailableSeats,
  getSeatStatus,
} from './seat-limits';

describe('seat-limits utils', () => {
  const wsId = 'ws-123';

  const createMockSupabase = (
    subscription: any,
    memberCount: number,
    invites: { workspace: number; email: number } = { workspace: 0, email: 0 },
    freePlaces: {
      data: { max_members: number; pending: number; used: number }[] | null;
      error: { message: string } | null;
    } = { data: [], error: null }
  ) => {
    const product = subscription?.workspace_subscription_products ?? null;
    const dbSubscription = subscription
      ? {
          ...subscription,
          product_id: subscription.product_id ?? 'product-1',
        }
      : null;
    const mockQuery: any = {
      from: vi.fn().mockImplementation((table) => {
        if (table === 'workspace_subscriptions') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: dbSubscription }),
          };
        }
        if (table === 'workspace_members') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ count: memberCount }),
          };
        }
        if (table === 'workspace_invites') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ count: invites.workspace }),
          };
        }
        if (table === 'workspace_email_invites') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ count: invites.email }),
          };
        }
        return {};
      }),
      schema: vi.fn().mockImplementation((schemaName) => {
        if (schemaName !== 'private') return {};

        return {
          rpc: vi.fn().mockResolvedValue(freePlaces),
          from: vi.fn().mockImplementation((table) => {
            if (table !== 'workspace_subscription_products') return {};

            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn().mockResolvedValue({
                data: product,
                error: null,
              }),
            };
          }),
        };
      }),
    };
    return mockQuery;
  };

  describe('getSeatStatus', () => {
    it('should return non-seat-based status when no subscription exists', async () => {
      const supabase = createMockSupabase(null, 0);
      const status = await getSeatStatus(supabase as any, wsId);

      expect(status.isSeatBased).toBe(false);
      expect(status.seatCount).toBe(Infinity);
      expect(status.canAddMember).toBe(true);
    });

    it('should return non-seat-based status for fixed pricing model', async () => {
      const subscription = {
        seat_count: null,
        workspace_subscription_products: { pricing_model: 'fixed' },
      };
      const supabase = createMockSupabase(subscription, 10);
      const status = await getSeatStatus(supabase as any, wsId);

      expect(status.isSeatBased).toBe(false);
      expect(status.seatCount).toBe(Infinity);
    });

    it('should return correct seat status for seat-based pricing', async () => {
      const subscription = {
        seat_count: 5,
        workspace_subscription_products: {
          pricing_model: 'seat_based',
          price_per_seat: 1000,
        },
      };
      const supabase = createMockSupabase(subscription, 3);
      const status = await getSeatStatus(supabase as any, wsId);

      expect(status.isSeatBased).toBe(true);
      expect(status.seatCount).toBe(5);
      expect(status.memberCount).toBe(3);
      expect(status.availableSeats).toBe(2);
      expect(status.canAddMember).toBe(true);
      expect(status.pricePerSeat).toBe(1000);
    });

    it('should cap available seats at 0 when over limit', async () => {
      const subscription = {
        workspace_subscription_products: {
          pricing_model: 'seat_based',
        },
        seat_count: 5,
      };
      const supabase = createMockSupabase(subscription, 7);
      const status = await getSeatStatus(supabase as any, wsId);

      expect(status.availableSeats).toBe(0);
      expect(status.canAddMember).toBe(false);
    });

    it('should increase available seats when member count decreases', async () => {
      const subscription = {
        seat_count: 5,
        workspace_subscription_products: {
          pricing_model: 'seat_based',
        },
      };

      // Case 1: 5 members, 0 available
      let supabase = createMockSupabase(subscription, 5);
      let status = await getSeatStatus(supabase as any, wsId);
      expect(status.availableSeats).toBe(0);
      expect(status.canAddMember).toBe(false);

      // Case 2: 4 members (one removed), 1 available
      supabase = createMockSupabase(subscription, 4);
      status = await getSeatStatus(supabase as any, wsId);
      expect(status.availableSeats).toBe(1);
      expect(status.canAddMember).toBe(true);
    });
  });

  describe('enforceSeatLimit', () => {
    it('should allow adding member when not seat-based', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'fixed' },
      };
      const supabase = createMockSupabase(subscription, 100);
      const result = await enforceSeatLimit(supabase as any, wsId);

      expect(result.allowed).toBe(true);
    });

    it('should allow adding member when seats are available', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'seat_based' },
        seat_count: 5,
      };
      const supabase = createMockSupabase(subscription, 4);
      const result = await enforceSeatLimit(supabase as any, wsId);

      expect(result.allowed).toBe(true);
    });

    it('should block adding member when seat limit is reached', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'seat_based' },
        seat_count: 5,
      };
      const supabase = createMockSupabase(subscription, 5);
      const result = await enforceSeatLimit(supabase as any, wsId);

      expect(result.allowed).toBe(false);
      expect(result.message).toContain('Seat limit reached');
    });
  });

  describe('getEffectiveAvailableSeats', () => {
    it('should return Infinity for non-seat-based plans', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'fixed' },
      };
      const supabase = createMockSupabase(subscription, 50);
      const result = await getEffectiveAvailableSeats(supabase as any, wsId);

      expect(result.effectiveAvailable).toBe(Infinity);
      expect(result.totalPending).toBe(0);
      expect(result.status.isSeatBased).toBe(false);
    });

    it('should subtract pending invites from available seats', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'seat_based' },
        seat_count: 10,
      };
      // 3 members + 2 workspace invites + 1 email invite = 6 used → 4 available
      const supabase = createMockSupabase(subscription, 3, {
        workspace: 2,
        email: 1,
      });
      const result = await getEffectiveAvailableSeats(supabase as any, wsId);

      expect(result.effectiveAvailable).toBe(4);
      expect(result.totalPending).toBe(3);
    });

    it('should cap effective available at 0', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'seat_based' },
        seat_count: 5,
      };
      // 4 members + 2 workspace invites = 6 used → 0 available (not -1)
      const supabase = createMockSupabase(subscription, 4, {
        workspace: 2,
        email: 0,
      });
      const result = await getEffectiveAvailableSeats(supabase as any, wsId);

      expect(result.effectiveAvailable).toBe(0);
    });
  });

  describe('canCreateInvitation', () => {
    it('should allow invitation when not seat-based', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'fixed' },
      };
      const supabase = createMockSupabase(subscription, 100);
      const result = await canCreateInvitation(supabase as any, wsId);

      expect(result.allowed).toBe(true);
    });

    it('should account for pending invitations', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'seat_based' },
        seat_count: 10,
      };
      // 5 members + 3 workspace invites + 1 email invite = 9 used
      const supabase = createMockSupabase(subscription, 5, {
        workspace: 3,
        email: 1,
      });
      const result = await canCreateInvitation(supabase as any, wsId);

      expect(result.allowed).toBe(true);
      expect(result.status?.availableSeats).toBe(1);
    });

    it('should block invitation when pending + members reach limit', async () => {
      const subscription = {
        workspace_subscription_products: { pricing_model: 'seat_based' },
        seat_count: 10,
      };
      // 7 members + 2 workspace invites + 1 email invite = 10 used
      const supabase = createMockSupabase(subscription, 7, {
        workspace: 2,
        email: 1,
      });
      const result = await canCreateInvitation(supabase as any, wsId);

      expect(result.allowed).toBe(false);
      expect(result.status?.availableSeats).toBe(0);
      expect(result.message).toContain(
        'No seats available for new invitations'
      );
    });
  });

  describe('member limit of the Free plan', () => {
    const free = (used: number, pending = 0) =>
      createMockSupabase(null, used, undefined, {
        data: [{ max_members: 50, pending, used }],
        error: null,
      }) as any;

    it('lets the 50th member join, whatever is pending', async () => {
      const result = await enforceSeatLimit(free(49, 30), wsId);
      expect(result.allowed).toBe(true);
    });

    it('refuses the 51st member and says what to do', async () => {
      const result = await enforceSeatLimit(free(50), wsId);
      expect(result).toMatchObject({
        allowed: false,
        code: 'FREE_MEMBER_LIMIT_REACHED',
        freePlaces: { maxMembers: 50, pending: 0, used: 50 },
      });
      expect(result.message).toContain('choose a paid plan');
    });

    it('refuses nobody twice: a workspace above the limit stays readable', async () => {
      const seats = await getEffectiveAvailableSeats(free(73, 4), wsId);
      expect(seats.effectiveAvailable).toBe(0);
      expect(seats.status.isSeatBased).toBe(false);
    });

    it('sends invitations only as far as places are left', async () => {
      expect((await canCreateInvitation(free(45, 4), wsId)).allowed).toBe(true);
      expect((await canCreateInvitation(free(45, 5), wsId)).allowed).toBe(
        false
      );
      const seats = await getEffectiveAvailableSeats(free(40, 3), wsId);
      expect(seats.effectiveAvailable).toBe(7);
    });

    it('always has room for guests', async () => {
      expect((await enforceSeatLimit(free(50), wsId, 'GUEST')).allowed).toBe(
        true
      );
      expect((await canCreateInvitation(free(50), wsId, 'GUEST')).allowed).toBe(
        true
      );
    });

    it('leaves the decision to the database when the lookup fails', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const broken = createMockSupabase(null, 50, undefined, {
        data: null,
        error: { message: 'unavailable' },
      }) as any;
      expect((await enforceSeatLimit(broken, wsId)).allowed).toBe(true);
      expect(log).toHaveBeenCalledOnce();
      log.mockRestore();
    });
  });
});
