import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import {
  FREE_MEMBER_LIMIT_REACHED,
  type FreeMemberPlaces,
  freeMemberLimitMessage,
  getFreeMemberPlaces,
  type WorkspaceMemberType,
} from './free-member-limit';
import { SEAT_ACTIVE_STATUSES } from './subscription-constants';

function privateSchema(supabase: TypedSupabaseClient) {
  return supabase.schema('private');
}

/**
 * Seat status information for a workspace subscription
 */
export interface SeatStatus {
  /** Whether the subscription uses seat-based pricing */
  isSeatBased: boolean;
  /** Number of purchased seats */
  seatCount: number;
  /** Current number of workspace members */
  memberCount: number;
  /** Available seats (seatCount - memberCount) */
  availableSeats: number;
  /** Whether a new member can be added */
  canAddMember: boolean;
  /** Price per seat in cents (if seat-based) */
  pricePerSeat: number | null;
}

/**
 * Result of seat limit enforcement check
 */
export interface SeatLimitResult {
  /** Whether the action is allowed */
  allowed: boolean;
  /** Error message if not allowed */
  message?: string;
  /** Why not, for the client to pick its text */
  code?: 'SEAT_LIMIT_REACHED' | typeof FREE_MEMBER_LIMIT_REACHED;
  /** Current seat status */
  status?: SeatStatus;
  /** Places on the Free plan, when its member limit applies */
  freePlaces?: FreeMemberPlaces;
}

/**
 * Get the seat status for a workspace
 * @param supabase - Supabase client instance
 * @param wsId - Workspace ID
 * @returns Current seat status including counts and availability
 */
export async function getSeatStatus(
  supabase: TypedSupabaseClient,
  wsId: string
): Promise<SeatStatus> {
  // Get active subscription info
  const { data: subscription, error } = await supabase
    .from('workspace_subscriptions')
    .select('seat_count, product_id')
    .eq('ws_id', wsId)
    .in('status', SEAT_ACTIVE_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('Error fetching seat status:', error.message);
    return {
      isSeatBased: true, // Be conservative on error
      seatCount: 0,
      memberCount: 0,
      availableSeats: 0,
      canAddMember: false,
      pricePerSeat: null,
    };
  }

  const { data: product, error: productError } = subscription?.product_id
    ? await privateSchema(supabase)
        .from('workspace_subscription_products')
        .select('pricing_model, price_per_seat')
        .eq('id', subscription.product_id)
        .maybeSingle()
    : { data: null, error: null };

  if (productError) {
    console.error('Error fetching seat product:', productError.message);
    return {
      isSeatBased: true,
      seatCount: 0,
      memberCount: 0,
      availableSeats: 0,
      canAddMember: false,
      pricePerSeat: null,
    };
  }

  // Always count current workspace members (needed for upgrade estimates)
  const { count: memberCount, error: countError } = await supabase
    .from('workspace_members')
    .select('*', { count: 'exact', head: true })
    .eq('ws_id', wsId);

  if (
    countError ||
    !Number.isSafeInteger(memberCount) ||
    (memberCount ?? -1) < 0 ||
    (subscription && !product)
  )
    return unavailableSeatStatus();
  const currentMembers = memberCount ?? 0;

  // If not seat-based, no limit applies
  if (!subscription || product?.pricing_model !== 'seat_based') {
    return {
      isSeatBased: false,
      seatCount: Infinity,
      memberCount: currentMembers,
      availableSeats: Infinity,
      canAddMember: true,
      pricePerSeat: null,
    };
  }

  if (
    !Number.isSafeInteger(subscription.seat_count) ||
    (subscription.seat_count ?? 0) < 1
  )
    return unavailableSeatStatus();
  const seatCount = subscription.seat_count ?? 1;
  const availableSeats = Math.max(0, seatCount - currentMembers);

  return {
    isSeatBased: true,
    seatCount,
    memberCount: currentMembers,
    availableSeats,
    canAddMember: availableSeats > 0,
    pricePerSeat: product?.price_per_seat,
  };
}

/**
 * Enforce seat limit before adding a member to a workspace
 * @param supabase - Supabase client instance
 * @param wsId - Workspace ID
 * @param memberType - What the account becomes; a guest needs no free place
 * @returns Result indicating if action is allowed with optional error message
 */
export async function enforceSeatLimit(
  supabase: TypedSupabaseClient,
  wsId: string,
  memberType: WorkspaceMemberType = 'MEMBER'
): Promise<SeatLimitResult> {
  const status = await getSeatStatus(supabase, wsId);

  if (!status.isSeatBased) {
    const places = await getFreeMemberPlaces(supabase, wsId);
    return freePlacesResult(status, places, memberType, 'join');
  }

  if (status.seatCount === 0) {
    return {
      allowed: false,
      code: 'SEAT_LIMIT_REACHED',
      status,
      message:
        'Seat usage is temporarily unavailable. Please try again before changing capacity.',
    };
  }

  if (!status.canAddMember) {
    return {
      allowed: false,
      code: 'SEAT_LIMIT_REACHED',
      message: `Seat limit reached (${status.memberCount}/${status.seatCount}). Please purchase more seats to add members.`,
      status,
    };
  }

  return { allowed: true, status };
}

/**
 * Effective seat availability including pending invitations
 */
export interface EffectiveSeatAvailability {
  /** Seat status for the workspace */
  status: SeatStatus;
  /** Number of pending invitations (workspace + email) */
  totalPending: number;
  /** Seats or free places left after members and pending invites */
  effectiveAvailable: number;
  /** Places on the Free plan, when its member limit applies */
  freePlaces?: FreeMemberPlaces;
}

/**
 * Get effective available seats accounting for pending invitations.
 * Shared by canCreateInvitation (single invite) and batch-invite routes.
 * @param supabase - Supabase client instance
 * @param wsId - Workspace ID
 * @returns Effective seat availability or null if not seat-based
 */
export async function getEffectiveAvailableSeats(
  supabase: TypedSupabaseClient,
  wsId: string
): Promise<EffectiveSeatAvailability> {
  const status = await getSeatStatus(supabase, wsId);

  if (!status.isSeatBased) {
    const freePlaces = await getFreeMemberPlaces(supabase, wsId);
    if (!freePlaces) {
      return { status, totalPending: 0, effectiveAvailable: Infinity };
    }
    return {
      status,
      totalPending: freePlaces.pending,
      effectiveAvailable: placesLeft(freePlaces, 'invite'),
      freePlaces,
    };
  }

  const [
    { count: workspaceInvitesCount, error: workspaceError },
    { count: emailInvitesCount, error: emailError },
  ] = await Promise.all([
    supabase
      .from('workspace_invites')
      .select('*', { count: 'exact', head: true })
      .eq('ws_id', wsId),
    supabase
      .from('workspace_email_invites')
      .select('*', { count: 'exact', head: true })
      .eq('ws_id', wsId),
  ]);

  if (
    workspaceError ||
    emailError ||
    ![workspaceInvitesCount, emailInvitesCount].every(
      (count) => Number.isSafeInteger(count) && (count ?? -1) >= 0
    )
  )
    return {
      status: unavailableSeatStatus(),
      totalPending: 0,
      effectiveAvailable: 0,
    };
  const totalPending = (workspaceInvitesCount ?? 0) + (emailInvitesCount ?? 0);
  const effectiveUsed = status.memberCount + totalPending;
  const effectiveAvailable = Math.max(0, status.seatCount - effectiveUsed);

  return { status, totalPending, effectiveAvailable };
}

/**
 * Check if a workspace has room for new invitations
 * Takes into account both current members and pending invitations
 * @param supabase - Supabase client instance
 * @param wsId - Workspace ID
 * @param memberType - What the invited account becomes; a guest needs no place
 * @returns Result indicating if invitations are allowed
 */
export async function canCreateInvitation(
  supabase: TypedSupabaseClient,
  wsId: string,
  memberType: WorkspaceMemberType = 'MEMBER'
): Promise<SeatLimitResult> {
  const { status, totalPending, effectiveAvailable, freePlaces } =
    await getEffectiveAvailableSeats(supabase, wsId);

  if (!status.isSeatBased) {
    return freePlacesResult(status, freePlaces ?? null, memberType, 'invite');
  }

  if (status.seatCount === 0) {
    return {
      allowed: false,
      code: 'SEAT_LIMIT_REACHED',
      status,
      message:
        'Seat usage is temporarily unavailable. Please try again before changing capacity.',
    };
  }

  if (effectiveAvailable === 0) {
    return {
      allowed: false,
      code: 'SEAT_LIMIT_REACHED',
      message: `No seats available for new invitations. Current: ${status.memberCount} members, ${totalPending} pending. Total seats: ${status.seatCount}.`,
      status: {
        ...status,
        availableSeats: effectiveAvailable,
        canAddMember: false,
      },
    };
  }

  return {
    allowed: true,
    status: {
      ...status,
      availableSeats: effectiveAvailable,
    },
  };
}

/**
 * Calculate the cost of adding additional seats
 * @param currentPricePerSeat - Price per seat in cents
 * @param additionalSeats - Number of seats to add
 * @returns Total cost in cents
 */
export function calculateSeatCost(
  currentPricePerSeat: number,
  additionalSeats: number
): number {
  return currentPricePerSeat * additionalSeats;
}

/** Open invitations count against new invitations, never against joining. */
function placesLeft(places: FreeMemberPlaces, purpose: 'invite' | 'join') {
  const taken = places.used + (purpose === 'invite' ? places.pending : 0);
  return Math.max(0, places.maxMembers - taken);
}

function freePlacesResult(
  status: SeatStatus,
  freePlaces: FreeMemberPlaces | null,
  memberType: WorkspaceMemberType,
  purpose: 'invite' | 'join'
): SeatLimitResult {
  if (!freePlaces) return { allowed: true, status };
  if (memberType === 'GUEST' || placesLeft(freePlaces, purpose) > 0) {
    return { allowed: true, freePlaces, status };
  }
  return {
    allowed: false,
    code: FREE_MEMBER_LIMIT_REACHED,
    freePlaces,
    message: freeMemberLimitMessage(freePlaces.maxMembers),
    status,
  };
}

function unavailableSeatStatus(): SeatStatus {
  return {
    isSeatBased: true,
    seatCount: 0,
    memberCount: 0,
    availableSeats: 0,
    canAddMember: false,
    pricePerSeat: null,
  };
}
