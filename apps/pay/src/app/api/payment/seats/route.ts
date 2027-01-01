import type { Subscription } from '@tuturuuu/payment/polar';
import { createPolarClient } from '@tuturuuu/payment/polar/server';
import { syncSubscriptionToDatabase } from '@tuturuuu/payment-core/polar-subscription-helper';
import { getSeatStatus } from '@tuturuuu/payment-core/seat-limits';
import { validCheckoutSeats } from '@tuturuuu/payment-core/self-serve-products';
import { SEAT_ACTIVE_STATUSES } from '@tuturuuu/payment-core/subscription-constants';
import { resolveSatelliteRequestActor } from '@tuturuuu/satellite/workspace-access';
import type { WorkspaceSubscriptionProduct } from '@tuturuuu/types/db';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { getRequiredWorkspaceSeats } from '@/lib/subscription-seats';

/**
 * Resolve the caller on a satellite.
 *
 * A session on pay.tuturuuu.com is normally an app-session JWT, and the
 * cookie-backed Supabase client is anonymous in that case — resolving (or
 * authorizing) through it alone silently rejects valid callers. Prefer the app
 * session and fall back to the Supabase cookie session.
 */
/**
 * GET /api/payment/seats?wsId=xxx
 * Get current seat status for a workspace
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const wsId = url.searchParams.get('wsId');

    if (!wsId) {
      return NextResponse.json(
        { error: 'Missing wsId parameter' },
        { status: 400 }
      );
    }

    // Verify user has access to the workspace
    const actor = await resolveSatelliteRequestActor(req, ['pay', 'platform']);
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { admin: sbAdmin, user } = actor;

    // Authorize with the admin client filtered by the authenticated user id:
    // the cookie client is anonymous for app-session callers.
    const workspaceMember = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: sbAdmin,
    });

    if (workspaceMember.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!workspaceMember.ok) {
      return NextResponse.json(
        { error: 'Not a member of this workspace' },
        { status: 403 }
      );
    }

    const status = await getSeatStatus(sbAdmin, wsId);
    return NextResponse.json({
      ...status,
      seatCount: Number.isFinite(status.seatCount) ? status.seatCount : -1,
      availableSeats: Number.isFinite(status.availableSeats)
        ? status.availableSeats
        : -1,
    });
  } catch (error) {
    console.error('Error getting seat status:', error);
    return NextResponse.json(
      { error: 'Failed to get seat status' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/payment/seats
 * Update subscription seat count for a workspace
 */
export async function POST(req: Request) {
  try {
    const { wsId, newSeatCount } = await req.json();

    if (
      typeof wsId !== 'string' ||
      !wsId ||
      !validCheckoutSeats(newSeatCount)
    ) {
      return NextResponse.json(
        {
          error: 'Provide wsId and an integer newSeatCount between 1 and 1000',
        },
        { status: 400 }
      );
    }

    // Verify user is authenticated and has permission
    const actor = await resolveSatelliteRequestActor(req, ['pay', 'platform']);
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { admin: sbAdmin, user } = actor;

    // Check if user is the workspace creator (has billing permission)
    const { data: workspace } = await sbAdmin
      .from('workspaces')
      .select('creator_id')
      .eq('id', wsId)
      .single();

    if (!workspace || workspace.creator_id !== user.id) {
      return NextResponse.json(
        { error: 'Only the workspace owner can adjust seats' },
        { status: 403 }
      );
    }

    // Get current subscription, then resolve private product limits.
    const { data: subscription } = await sbAdmin
      .from('workspace_subscriptions')
      .select('*')
      .eq('ws_id', wsId)
      .in('status', SEAT_ACTIVE_STATUSES)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: product } = subscription?.product_id
      ? await sbAdmin
          .schema('private')
          .from('workspace_subscription_products')
          .select('pricing_model, max_seats, min_seats, price_per_seat')
          .eq('id', subscription.product_id)
          .maybeSingle()
      : { data: null };

    if (!subscription || product?.pricing_model !== 'seat_based') {
      return NextResponse.json(
        { error: 'No active seat-based subscription found' },
        { status: 400 }
      );
    }

    const requiredSeats = await getRequiredWorkspaceSeats(sbAdmin, wsId);
    if (
      requiredSeats === null ||
      !validCheckoutSeats(subscription.seat_count)
    ) {
      return NextResponse.json(
        { error: 'Workspace seat capacity could not be verified' },
        { status: 503 }
      );
    }
    // Validate new seat count against constraints
    const seatProduct = product as Pick<
      WorkspaceSubscriptionProduct,
      'pricing_model' | 'min_seats' | 'max_seats' | 'price_per_seat'
    > | null;
    if (
      !seatProduct ||
      !Number.isSafeInteger(seatProduct.min_seats) ||
      (seatProduct.min_seats ?? 0) < 1 ||
      (seatProduct.max_seats !== null &&
        (!Number.isSafeInteger(seatProduct.max_seats) ||
          seatProduct.max_seats < (seatProduct.min_seats ?? 1)))
    ) {
      return NextResponse.json(
        { error: 'Product seat limits could not be verified' },
        { status: 503 }
      );
    }
    const minSeats = Math.max(requiredSeats, seatProduct.min_seats ?? 1);
    const maxSeats = seatProduct?.max_seats ?? Infinity;

    if (newSeatCount < minSeats) {
      return NextResponse.json(
        {
          error: `Seat count cannot be less than the minimum required (${minSeats})`,
        },
        { status: 400 }
      );
    }

    if (newSeatCount > maxSeats) {
      return NextResponse.json(
        {
          error: `Seat count cannot exceed maximum (${maxSeats})`,
        },
        { status: 400 }
      );
    }

    const previousSeats = subscription.seat_count;

    // Update subscription in Polar (prorated billing)
    const polar = createPolarClient();

    let updatedSubscription: Subscription;
    try {
      const live = await polar.subscriptions.get({
        id: subscription.polar_subscription_id,
      });
      if (
        live.product.id !== subscription.product_id ||
        (live.seats !== previousSeats && live.seats !== newSeatCount)
      ) {
        return NextResponse.json(
          { error: 'Subscription changed. Reload billing before confirming.' },
          { status: 409 }
        );
      }
      // The change would charge the card whose payment is being retried.
      if (live.status === 'past_due' && live.seats !== newSeatCount) {
        return NextResponse.json(
          {
            error:
              'The last payment did not go through. Update the payment method before changing seats.',
          },
          { status: 409 }
        );
      }
      // Polar PATCH locks the subscription row and treats an unchanged absolute
      // seat quantity as a no-op (subscription/endpoints.py and service.py).
      // A retry after a successful charge only reconciles the existing result.
      updatedSubscription =
        live.seats === newSeatCount
          ? live
          : await polar.subscriptions.update({
              id: subscription.polar_subscription_id,
              subscriptionUpdate: {
                seats: newSeatCount,
                prorationBehavior: 'invoice',
              },
            });
    } catch {
      console.error('Polar subscription seat update failed');
      return NextResponse.json(
        { error: 'Failed to update subscription with payment provider' },
        { status: 500 }
      );
    }

    let syncPending = false;
    try {
      const projection = await syncSubscriptionToDatabase(sbAdmin, {
        ...updatedSubscription,
        metadata: { ...updatedSubscription.metadata, wsId },
      });
      syncPending = !projection.subscriptionData;
    } catch {
      console.error('Subscription seat projection is pending reconciliation');
      syncPending = true;
    }

    return NextResponse.json({
      success: true,
      syncPending,
      previousSeats,
      newSeats: newSeatCount,
      seatChange: newSeatCount - previousSeats,
      pricePerSeat: product?.price_per_seat,
    });
  } catch (error) {
    console.error('Error updating seats:', error);
    return NextResponse.json(
      { error: 'Failed to update seats' },
      { status: 500 }
    );
  }
}
