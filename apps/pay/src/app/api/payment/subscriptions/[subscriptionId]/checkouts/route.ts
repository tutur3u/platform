import {
  createPolarClient,
  ResourceNotFound,
} from '@tuturuuu/payment/polar/server';
import {
  activeWorkspaceCatalog,
  resolveWorkspaceCheckoutCurrency,
} from '@tuturuuu/payment-core/public-prices';
import { convertWorkspaceIDToExternalID } from '@tuturuuu/payment-core/subscription-helper';
import {
  getSelfServePlanChangeError,
  isSelfServeWorkspaceProduct,
} from '@tuturuuu/payment-core/self-serve-products';
import { resolveSatelliteRequestActor } from '@tuturuuu/satellite/workspace-access';
import {
  sanitizeLogError,
  sanitizeLogValue,
} from '@tuturuuu/utils/log-sanitizer';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { BASE_URL } from '@/constants/common';
import {
  arePlanPurchasesOpen,
  planPurchasesPausedResponse,
} from '@/lib/plan-purchases';
import { getSubscriptionTransitionSeats } from '@/lib/subscription-seats';

const checkoutPreferences = z.object({
  wsId: z.string().min(1),
  productId: z.string().min(1),
  currency: z.enum(['usd', 'vnd']).optional(),
  locale: z.string().trim().min(1).max(35).optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subscriptionId: string }> }
) {
  const { subscriptionId } = await params;

  const parsed = checkoutPreferences.safeParse(
    await request.json().catch(() => null)
  );
  if (!subscriptionId || !parsed.success) {
    return NextResponse.json(
      { error: 'Subscription ID, Product ID and Workspace ID are required' },
      { status: 400 }
    );
  }

  const { wsId, productId, currency: override, locale } = parsed.data;
  const actor = await resolveSatelliteRequestActor(request, [
    'pay',
    'platform',
  ]);
  if (!actor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { admin: supabase, user } = actor;

  const {
    data: hasManageSubscriptionPermission,
    error: hasManageSubscriptionPermissionError,
  } = await supabase.rpc('has_workspace_permission', {
    p_user_id: user.id,
    p_ws_id: wsId,
    p_permission: 'manage_subscription',
  });

  if (hasManageSubscriptionPermissionError) {
    console.error(
      'Error checking manage subscription permission:',
      sanitizeLogError(hasManageSubscriptionPermissionError)
    );
    return NextResponse.json(
      {
        error: `Error checking manage subscription permission: ${hasManageSubscriptionPermissionError.message}`,
      },
      { status: 500 }
    );
  }

  if (!hasManageSubscriptionPermission) {
    console.error(
      `You are not authorized to create subscription for wsId: ${sanitizeLogValue(wsId)}`
    );
    return NextResponse.json(
      { error: 'Unauthorized: You are not authorized to create subscription' },
      { status: 403 }
    );
  }

  if (!(await arePlanPurchasesOpen())) return planPurchasesPausedResponse();

  const { data: workspace, error: workspaceError } = await supabase
    .from('workspaces')
    .select('*')
    .eq('id', wsId)
    .maybeSingle();

  if (workspaceError) {
    console.error(
      'Error fetching workspace:',
      sanitizeLogError(workspaceError)
    );
    return NextResponse.json(
      { error: 'An error occurred while fetching the workspace' },
      { status: 500 }
    );
  }

  if (!workspace) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
  }

  // Get subscription from database
  const { data: subscription, error: subscriptionError } = await supabase
    .from('workspace_subscriptions')
    .select('*')
    .eq('id', subscriptionId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (subscriptionError) {
    console.error(
      'Error fetching subscription:',
      sanitizeLogError(subscriptionError)
    );
    return NextResponse.json(
      { error: 'An error occurred while fetching the subscription' },
      { status: 500 }
    );
  }

  if (!subscription) {
    return NextResponse.json(
      { error: 'Subscription not found' },
      { status: 404 }
    );
  }

  const { data: targetProduct, error: targetError } = await supabase
    .schema('private')
    .from('workspace_subscription_products')
    .select(
      'id, tier, pricing_model, archived, price, min_seats, max_seats, price_per_seat, recurring_interval'
    )
    .eq('id', productId)
    .maybeSingle();
  if (targetError)
    return NextResponse.json(
      { error: 'Product availability could not be verified' },
      { status: 503 }
    );
  if (!targetProduct || !isSelfServeWorkspaceProduct(targetProduct)) {
    return NextResponse.json(
      { error: 'This product is not available for new purchases' },
      { status: 400 }
    );
  }
  if (!subscription.product_id)
    return NextResponse.json(
      { error: 'Current pricing model unavailable' },
      { status: 503 }
    );
  const { data: currentProduct, error: currentError } = await supabase
    .schema('private')
    .from('workspace_subscription_products')
    .select('tier, pricing_model, price')
    .eq('id', subscription.product_id)
    .maybeSingle();
  if (currentError || !currentProduct)
    return NextResponse.json(
      { error: 'Current pricing model unavailable' },
      { status: 503 }
    );
  const transitionError = getSelfServePlanChangeError(
    currentProduct.tier,
    targetProduct.tier
  );
  if (transitionError)
    return NextResponse.json({ error: transitionError }, { status: 400 });
  // Polar only accepts an existing Free subscription in checkout. Paid
  // subscriptions use guarded updates, preserving their billing relationship.
  if (currentProduct.tier !== 'FREE')
    return NextResponse.json(
      {
        error:
          'Paid subscriptions require a confirmed plan update, not checkout',
      },
      { status: 409 }
    );

  let seats: number | undefined;
  if (targetProduct.pricing_model === 'seat_based') {
    const capacity = await getSubscriptionTransitionSeats(
      supabase,
      subscription,
      currentProduct.pricing_model,
      targetProduct
    );
    if (!capacity.ok)
      return NextResponse.json(
        { error: capacity.error },
        { status: capacity.status }
      );
    seats = capacity.seats;
  }

  // HERE is where you add the metadata
  try {
    const polar = createPolarClient();
    const offer = activeWorkspaceCatalog()?.find(
      (entry) => entry.productId === productId
    );
    if (override && !offer) {
      return NextResponse.json(
        { error: 'Checkout currency is unavailable for this product' },
        { status: 400 }
      );
    }

    let billingCountry: string | undefined;
    if (offer && !override) {
      try {
        const customer = await polar.customers.getExternal({
          externalId: convertWorkspaceIDToExternalID(wsId),
        });
        billingCountry = customer.billingAddress?.country;
      } catch (error) {
        if (!(error instanceof ResourceNotFound)) throw error;
      }
    }

    const currency = offer
      ? resolveWorkspaceCheckoutCurrency({
          override,
          billingCountry,
          locale:
            locale ??
            (typeof user.user_metadata?.locale === 'string'
              ? user.user_metadata.locale
              : null),
        })
      : undefined;

    const expectedPriceId =
      currency && offer
        ? currency === 'vnd'
          ? offer.vndPriceId
          : offer.priceId
        : null;
    if (currency && offer && expectedPriceId) {
      const { data: price, error } = await supabase
        .schema('private')
        .from('workspace_subscription_product_prices')
        .select('price_id,amount_per_seat')
        .eq('product_id', productId)
        .eq('currency', currency)
        .eq('is_current', true)
        .maybeSingle();
      const unitAmount =
        currency === 'vnd' ? offer.vndUnitAmount : offer.unitAmount;
      if (
        error ||
        price?.price_id !== expectedPriceId ||
        price.amount_per_seat !== unitAmount
      ) {
        return NextResponse.json(
          { error: 'Checkout price could not be verified' },
          { status: 503 }
        );
      }
    }

    const checkoutSession = await polar.checkouts.create({
      subscriptionId: subscription.polar_subscription_id,
      metadata: { wsId },
      products: [productId],
      ...(currency ? { currency } : {}),
      requireBillingAddress: true,
      seats,
      minSeats: seats,
      maxSeats:
        seats === undefined ? undefined : (targetProduct.max_seats ?? 1000),
      embedOrigin: BASE_URL,
      successUrl: `${BASE_URL}/${wsId}/billing/success?checkoutId={CHECKOUT_ID}`,
    });

    if (currency && expectedPriceId) {
      if (
        checkoutSession.productId !== productId ||
        checkoutSession.currency.toLowerCase() !== currency ||
        (checkoutSession.productPriceId !== null &&
          checkoutSession.productPriceId !== expectedPriceId)
      ) {
        return NextResponse.json(
          { error: 'Checkout currency could not be verified' },
          { status: 502 }
        );
      }
    }

    return NextResponse.json({ url: checkoutSession.url });
  } catch (error) {
    console.error(
      'Failed to create checkout session:',
      sanitizeLogError(error)
    );
    return NextResponse.json(
      { error: 'Failed to create checkout session' },
      { status: 500 }
    );
  }
}
