import type { Polar } from '@tuturuuu/payment/polar';
import { isPolarNotFound } from '@tuturuuu/payment/polar/errors';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { errorCodes } from '@tuturuuu/utils/log-sanitizer';
import { SEAT_ACTIVE_STATUSES } from './subscription-constants';

/** A full page could hide a further product, so it counts as unverified. */
const ACTIVE_ROW_LIMIT = 20;

function privateSchema(supabase: TypedSupabaseClient) {
  return supabase.schema('private');
}

/**
 * The active subscription that decides about seats, or null without one.
 *
 * Two active rows of the same product are simultaneous copies of one plan, so
 * the newest is used. Rows of different products stay an error: a newer free
 * plan must not hide the seats of a paid one.
 */
async function getActiveSeatSubscription(
  supabase: TypedSupabaseClient,
  wsId: string
) {
  const { data: subscriptions, error: subscriptionError } = await supabase
    .from('workspace_subscriptions')
    .select('polar_subscription_id, product_id')
    .eq('ws_id', wsId)
    .in('status', SEAT_ACTIVE_STATUSES)
    .order('created_at', { ascending: false })
    .order('id')
    .limit(ACTIVE_ROW_LIMIT);

  if (
    subscriptionError ||
    !subscriptions ||
    subscriptions.length === ACTIVE_ROW_LIMIT ||
    subscriptions.some((row) => row.product_id !== subscriptions[0]?.product_id)
  )
    throw new Error('Seat subscription could not be verified');
  const subscription = subscriptions[0];
  if (!subscription) return null;
  if (!subscription.product_id)
    throw new Error('Seat product could not be verified');

  const { data: product, error: productError } = await privateSchema(supabase)
    .from('workspace_subscription_products')
    .select('pricing_model')
    .eq('id', subscription.product_id)
    .maybeSingle();

  if (productError || !product?.pricing_model)
    throw new Error('Seat product could not be verified');
  if (product.pricing_model !== 'seat_based') return null;
  if (!subscription.polar_subscription_id)
    throw new Error('Polar seat subscription is missing');

  return subscription;
}

/**
 * Ensures a personal Polar customer exists for a user
 * Personal customers use externalId = userId (not workspace_${wsId})
 */
export async function ensurePersonalPolarCustomer(
  polar: Polar,
  supabase: TypedSupabaseClient,
  userId: string
) {
  try {
    // Try to get existing personal customer by externalId = userId
    const existingCustomer = await polar.customers.getExternal({
      externalId: userId,
    });

    if (existingCustomer) {
      return existingCustomer;
    }
  } catch (_error) {
    // Customer doesn't exist - create it
    console.log(
      `Personal Polar customer not found for user ${userId}, creating...`
    );
  }

  // Fetch user email from user_private_details
  const { data: userPrivate } = await supabase
    .from('user_private_details')
    .select('email')
    .eq('user_id', userId)
    .single();

  if (!userPrivate?.email) {
    throw new Error(`User email not found for userId: ${userId}`);
  }

  // Fetch user display name
  const { data: userData } = await supabase
    .from('users')
    .select('display_name')
    .eq('id', userId)
    .single();

  // Create personal Polar customer
  const customer = await polar.customers.create({
    externalId: userId,
    email: userPrivate.email,
    name: userData?.display_name || userPrivate.email.split('@')[0],
  });

  console.log(
    `Created personal Polar customer for user ${userId}: ${customer.id}`
  );

  return customer;
}

/**
 * Result type for seat assignment operations
 */
export type SeatAssignmentResult =
  | { required: false } // Not seat-based subscription
  | { required: true; success: true; seatId: string }
  | { required: true; success: false; error: string };

/**
 * Assigns a Polar seat to a workspace member
 * Only applies to seat-based subscriptions
 * Uses immediateClaim: true to skip invitation email
 */
export async function assignSeatToMember(
  polar: Polar,
  supabase: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<SeatAssignmentResult> {
  const subscription = await getActiveSeatSubscription(supabase, wsId);

  // No active subscription or not seat-based
  if (!subscription) {
    return { required: false };
  }

  try {
    // Ensure the user has a personal Polar customer
    await ensurePersonalPolarCustomer(polar, supabase, userId);

    // Assign seat with immediate claim
    const seat = await polar.customerSeats.assignSeat({
      subscriptionId: subscription.polar_subscription_id!,
      externalCustomerId: userId,
      immediateClaim: true,
    });

    console.log(
      `Assigned Polar seat ${seat.id} to user ${userId} in workspace ${wsId}`
    );

    return { required: true, success: true, seatId: seat.id };
  } catch (error) {
    console.error('Failed to assign Polar seat:', errorCodes(error));
    return {
      required: true,
      success: false,
      error: 'A seat could not be assigned.',
    };
  }
}

/**
 * Revokes a Polar seat from a workspace member
 * Best-effort: logs warning if seat not found but doesn't throw
 */
export async function revokeSeatFromMember(
  polar: Polar,
  supabase: TypedSupabaseClient,
  wsId: string,
  userId: string,
  options: { throwOnFailure?: boolean } = {}
): Promise<void> {
  try {
    const subscription = await getActiveSeatSubscription(supabase, wsId);

    // No active subscription or not seat-based
    if (!subscription) {
      return; // Skip for non-seat-based subscriptions
    }

    // Get the user's personal Polar customer to find their internal ID
    const customer = await polar.customers.getExternal({
      externalId: userId,
    });

    if (!customer) {
      console.warn(
        `No Polar customer found for user ${userId} - cannot revoke seat`
      );
      return;
    }

    // List all seats for this subscription
    const seatsList = await polar.customerSeats.listSeats({
      subscriptionId: subscription.polar_subscription_id!,
    });

    // Find the seat for this user (match by Polar's internal customerId)
    const userSeat = seatsList.seats.find((seat) => {
      return seat.customerId === customer.id && seat.status !== 'revoked';
    });

    if (!userSeat) {
      console.warn(
        `No Polar seat found for user ${userId} in workspace ${wsId} - may have already been revoked`
      );
      return;
    }

    // Revoke the seat
    await polar.customerSeats.revokeSeat({
      seatId: userSeat.id,
    });

    console.log(
      `Revoked Polar seat ${userSeat.id} from user ${userId} in workspace ${wsId}`
    );
  } catch (error) {
    if (isPolarNotFound(error)) return;
    console.error('Failed to revoke Polar seat:', errorCodes(error));
    if (options.throwOnFailure) throw error;
  }
}

/** Revoke the exact seat created by the current acceptance attempt. */
export async function revokeAssignedSeat(
  polar: Polar,
  seatId: string
): Promise<void> {
  await polar.customerSeats.revokeSeat({ seatId });
}

/**
 * Assigns seats to all current workspace members
 * Used during plan upgrade to seat-based subscription
 * Partial failures are logged but don't block overall operation
 */
export async function assignSeatsToAllMembers(
  polar: Polar,
  supabase: TypedSupabaseClient,
  wsId: string,
  polarSubscriptionId: string
): Promise<void> {
  // Get all workspace members
  const { data: members } = await supabase
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId);

  if (!members || members.length === 0) {
    console.log(`No members to assign seats for workspace ${wsId}`);
    return;
  }

  console.log(
    `Assigning seats to ${members.length} members in workspace ${wsId}`
  );

  let successCount = 0;
  let failureCount = 0;

  // Assign seats to each member
  for (const member of members) {
    try {
      await ensurePersonalPolarCustomer(polar, supabase, member.user_id);

      await polar.customerSeats.assignSeat({
        subscriptionId: polarSubscriptionId,
        externalCustomerId: member.user_id,
        immediateClaim: true,
      });

      successCount++;
    } catch (error) {
      failureCount++;
      console.error(
        `Failed to assign seat to user ${member.user_id}:`,
        errorCodes(error)
      );
    }
  }

  console.log(
    `Seat assignment complete for workspace ${wsId}: ${successCount} success, ${failureCount} failures`
  );
}
