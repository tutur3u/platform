import { isInventoryEnabled } from '@tuturuuu/inventory-core/access';
import {
  assertCheckoutItemsOffered,
  CheckoutItemUnavailableError,
} from '@tuturuuu/inventory-core/commerce/checkout-offer';
import {
  getCheckoutByPublicToken,
  markCheckoutProvider,
} from '@tuturuuu/inventory-core/commerce/checkouts';
import { createInventoryPolarCheckout } from '@tuturuuu/inventory-core/commerce/polar';
import {
  getPublicStorefront,
  revalidatePublicStorefront,
} from '@tuturuuu/inventory-core/commerce/public-storefront';
import { checkoutCreatePayloadSchema } from '@tuturuuu/inventory-core/commerce/schemas';
import {
  createSimulatedCheckoutResponse,
  SimulatedCheckoutPriceError,
} from '@tuturuuu/inventory-core/commerce/simulated-checkout';
import {
  assertInventorySquarePosReady,
  assertInventorySquareReady,
  createInventorySquarePosCheckout,
  createInventorySquareTerminalCheckout,
  resolveInventorySquareTerminalDevice,
} from '@tuturuuu/inventory-core/commerce/square';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { INVENTORY_APP_URL } from '@/constants/common';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { authorizeSquareCheckoutStaff } from '@/lib/square-checkout-access';
import { resolveSquareCheckoutMethod } from '@/lib/square-checkout-method';
import { getCheckoutBuyerPayload } from './checkout-buyer';
import { getStorefrontUrl } from './storefront-url';

interface Params {
  params: Promise<{ slug: string }>;
}

type InventoryCheckoutRpcData = {
  publicToken?: string;
  public_token?: string;
};

type RpcClient = {
  schema: (schema: 'private') => {
    from: (table: 'inventory_storefront_events') => {
      insert: (payload: Record<string, unknown>) => Promise<{
        error: { message?: string } | null;
      }>;
    };
    rpc: (
      fn:
        | 'create_inventory_checkout_session'
        | 'release_inventory_checkout_session',
      args: Record<string, unknown>
    ) => Promise<{
      data: InventoryCheckoutRpcData | null;
      error: { message?: string } | null;
    }>;
  };
};

type PrivateInventoryClient = ReturnType<RpcClient['schema']>;

async function recordCheckoutAnalyticsEvent(
  privateInventory: PrivateInventoryClient,
  {
    checkoutId,
    customerAuthUid,
    eventType,
    metadata,
    storefront,
  }: {
    checkoutId?: string | null;
    customerAuthUid: string | null;
    eventType: 'checkout_created' | 'checkout_failed';
    metadata?: Record<string, unknown>;
    storefront: {
      analyticsEnabled?: boolean;
      id: string;
      wsId: string;
    };
  }
) {
  if (!storefront.analyticsEnabled) return;

  const { error } = await privateInventory
    .from('inventory_storefront_events')
    .insert({
      checkout_session_id: checkoutId ?? null,
      customer_auth_uid: customerAuthUid,
      event_type: eventType,
      metadata: metadata ?? {},
      storefront_id: storefront.id,
      ws_id: storefront.wsId,
    });

  if (error) {
    console.error('Failed to record checkout analytics event', error);
  }
}

async function recordCheckoutAnalyticsEventWithAdmin(
  args: Parameters<typeof recordCheckoutAnalyticsEvent>[1]
) {
  try {
    const sbAdmin = (await createAdminClient()) as unknown as RpcClient;
    await recordCheckoutAnalyticsEvent(sbAdmin.schema('private'), args);
  } catch (error) {
    console.error('Failed to record checkout analytics event', error);
  }
}

async function loadAuthorizedStorefront(request: Request, slug: string) {
  const payload = await getPublicStorefront(slug);

  if (!payload || !(await isInventoryEnabled(payload.storefront.wsId))) {
    return {
      response: NextResponse.json({ message: 'Not found' }, { status: 404 }),
    };
  }

  if (payload.storefront.visibility !== 'private') return { payload };

  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: {
      targetApp: ['storefront', 'inventory'],
    },
  });

  if (!auth.ok) return { response: auth.response };

  const membership = await verifyWorkspaceMembershipType({
    supabase: auth.supabase,
    userId: auth.user.id,
    wsId: payload.storefront.wsId,
  });

  if (membership.error === 'membership_lookup_failed') {
    return {
      response: NextResponse.json(
        { message: 'Failed to verify workspace access' },
        { status: 500 }
      ),
    };
  }

  if (!membership.ok) {
    return {
      response: NextResponse.json({ message: 'Forbidden' }, { status: 403 }),
    };
  }

  return { payload };
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { slug } = await params;
    const access = await loadAuthorizedStorefront(request, slug);
    if (access.response) return access.response;
    const storefrontPayload = access.payload;
    if (!storefrontPayload) {
      return NextResponse.json({ message: 'Not found' }, { status: 404 });
    }

    const payload = checkoutCreatePayloadSchema.parse(await request.json());
    const checkoutAuth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: {
        targetApp: ['storefront', 'inventory'],
      },
    });

    if (!checkoutAuth.ok) return checkoutAuth.response;

    const buyerDefaults = getCheckoutBuyerPayload(checkoutAuth);
    const { cash, checkoutMethod, squareDeviceId, ...checkoutInputPayload } =
      payload;
    // Buyer-entered details win over the session defaults (so a shopper can name
    // a different recipient/contact), but the auth uid stays authoritative.
    const checkoutPayload = {
      ...checkoutInputPayload,
      customerAuthUid: buyerDefaults.customerAuthUid,
      customerEmail:
        payload.customerEmail?.trim() || buyerDefaults.customerEmail,
      customerName: payload.customerName?.trim() || buyerDefaults.customerName,
      customerPhone:
        payload.customerPhone?.trim() || buyerDefaults.customerPhone,
    };

    const configuredCheckoutMode = storefrontPayload.storefront.checkoutMode;
    const resolvedCheckoutMethod =
      configuredCheckoutMode === 'cash'
        ? 'cash'
        : (checkoutMethod ?? 'configured');

    if (configuredCheckoutMode === 'disabled') {
      return NextResponse.json(
        { message: 'Checkout is disabled for this storefront' },
        { status: 409 }
      );
    }

    if (configuredCheckoutMode === 'simulated') {
      if (resolvedCheckoutMethod === 'cash') {
        return NextResponse.json(
          { message: 'Cash checkout is unavailable for simulated storefronts' },
          { status: 409 }
        );
      }
      const simulatedCheckout = createSimulatedCheckoutResponse({
        payload: checkoutPayload,
        storeSlug: slug,
        storefrontPayload,
      });
      await recordCheckoutAnalyticsEventWithAdmin({
        customerAuthUid: checkoutPayload.customerAuthUid,
        eventType: 'checkout_created',
        metadata: { checkoutMode: 'simulated' },
        storefront: storefrontPayload.storefront,
      });

      return NextResponse.json(simulatedCheckout, { status: 201 });
    }

    assertCheckoutItemsOffered(checkoutPayload.lines, storefrontPayload);

    if (resolvedCheckoutMethod === 'cash' && !cash) {
      return NextResponse.json(
        { message: 'Cash wallet and category are required' },
        { status: 400 }
      );
    }

    let checkoutMode =
      resolvedCheckoutMethod === 'cash' ? 'cash' : configuredCheckoutMode;

    if (
      checkoutMode === 'cash' ||
      configuredCheckoutMode === 'square_pos' ||
      configuredCheckoutMode === 'square_terminal'
    ) {
      const staffAccess = await authorizeSquareCheckoutStaff(
        request,
        storefrontPayload.storefront.wsId,
        checkoutAuth.user
      );
      if (!staffAccess.ok) return staffAccess.response;

      const rateLimit = await checkRateLimit(
        `inventory:square-dispatch:${storefrontPayload.storefront.wsId}:${checkoutAuth.user.id}`,
        { maxRequests: 8, windowMs: 60_000 }
      );
      if (!('allowed' in rateLimit)) return rateLimit;

      if (
        checkoutMode !== 'cash' &&
        (configuredCheckoutMode === 'square_pos' ||
          configuredCheckoutMode === 'square_terminal')
      ) {
        const method = await resolveSquareCheckoutMethod({
          configuredCheckoutMode,
          wsId: storefrontPayload.storefront.wsId,
        });
        checkoutMode = method.checkoutMode;
      }
    }

    let terminalDeviceId: string | undefined;

    if (checkoutMode === 'square_terminal') {
      try {
        await assertInventorySquareReady(storefrontPayload.storefront.wsId);
      } catch (error) {
        return NextResponse.json(
          {
            message:
              error instanceof Error
                ? error.message
                : 'Square Terminal is not ready',
          },
          { status: 409 }
        );
      }

      try {
        terminalDeviceId = await resolveInventorySquareTerminalDevice({
          requestedDeviceId: squareDeviceId,
          wsId: storefrontPayload.storefront.wsId,
        });
      } catch (error) {
        return NextResponse.json(
          {
            code: 'SQUARE_TERMINAL_ROUTE_INVALID',
            message:
              error instanceof Error
                ? error.message
                : 'Select a valid Square Terminal.',
          },
          { status: 409 }
        );
      }
    }

    if (checkoutMode === 'square_pos') {
      if (squareDeviceId) {
        return NextResponse.json(
          {
            code: 'SQUARE_POS_CURRENT_DEVICE_ONLY',
            message:
              'Square POS App checkout opens on the staff device currently using this storefront; it cannot target another reader remotely.',
          },
          { status: 400 }
        );
      }
      try {
        await assertInventorySquarePosReady(storefrontPayload.storefront.wsId);
      } catch (error) {
        return NextResponse.json(
          {
            message:
              error instanceof Error
                ? error.message
                : 'Square POS app is not ready',
          },
          { status: 409 }
        );
      }
    }

    const sbAdmin = (await createAdminClient()) as unknown as RpcClient;
    const privateRpc = sbAdmin.schema('private');
    const { data, error } = await privateRpc.rpc(
      'create_inventory_checkout_session',
      {
        p_payload: checkoutPayload,
        p_storefront_slug: slug,
      }
    );

    if (error) {
      return NextResponse.json(
        { message: error.message ?? 'Unable to reserve inventory' },
        { status: 409 }
      );
    }

    const publicToken = data?.publicToken ?? data?.public_token;
    if (!publicToken) {
      console.error('Inventory checkout RPC returned no public token', {
        data,
        slug,
      });
      return NextResponse.json(
        { message: 'Checkout reservation failed' },
        { status: 500 }
      );
    }

    // A reservation changes shopper-visible availability immediately. The
    // checkout path itself stays uncached, while this invalidates the public
    // catalog payload used by browse/product/cart routes.
    revalidatePublicStorefront(slug);

    const checkout = await getCheckoutByPublicToken(publicToken);
    if (!checkout) {
      return NextResponse.json(
        { message: 'Checkout reservation failed' },
        { status: 500 }
      );
    }

    if (checkoutMode === 'cash') {
      let cashCompleted = false;
      try {
        const cashSelection = cash;
        if (!cashSelection) {
          throw new Error('Cash wallet and category are required');
        }
        const { error: completionError } = await privateRpc.rpc(
          'complete_inventory_checkout_session_cash_payment' as never,
          {
            p_actor_id: checkoutAuth.user.id,
            p_category_id: cashSelection.categoryId,
            p_checkout_id: checkout.id,
            p_wallet_id: cashSelection.walletId,
            p_ws_id: checkout.wsId,
          }
        );
        if (completionError) throw completionError;
        cashCompleted = true;

        const completedCheckout =
          (await getCheckoutByPublicToken(publicToken)) ?? checkout;
        const nextUrl = `${getStorefrontUrl(request).replace(/\/$/u, '')}/${slug}/orders/${publicToken}`;
        revalidatePublicStorefront(slug);
        await recordCheckoutAnalyticsEvent(privateRpc, {
          checkoutId: checkout.id,
          customerAuthUid: checkoutPayload.customerAuthUid,
          eventType: 'checkout_created',
          metadata: { checkoutMode: 'cash' },
          storefront: storefrontPayload.storefront,
        });

        return NextResponse.json(
          {
            checkout: completedCheckout,
            checkoutMode: 'cash',
            checkoutUrl: nextUrl,
            nextUrl,
          },
          { status: 201 }
        );
      } catch (error) {
        if (cashCompleted) {
          console.error(
            'Cash checkout completed but response enrichment failed',
            error
          );
          const nextUrl = `${getStorefrontUrl(request).replace(/\/$/u, '')}/${slug}/orders/${publicToken}`;
          revalidatePublicStorefront(slug);
          return NextResponse.json(
            {
              checkout,
              checkoutMode: 'cash',
              checkoutUrl: nextUrl,
              nextUrl,
            },
            { status: 201 }
          );
        }
        if (!cashCompleted) {
          const { error: releaseError } = await privateRpc.rpc(
            'release_inventory_checkout_session',
            {
              p_checkout_id: checkout.id,
              p_ws_id: checkout.wsId,
            }
          );
          if (releaseError) {
            console.error(
              'Failed to release inventory checkout after cash error',
              releaseError
            );
          }
        }
        revalidatePublicStorefront(slug);
        console.error('Failed to complete cash inventory checkout', error);
        return NextResponse.json(
          {
            message:
              error instanceof Error && error.message
                ? error.message
                : 'Failed to complete cash checkout',
          },
          { status: 409 }
        );
      }
    }

    if (checkoutMode === 'square_terminal') {
      try {
        await markCheckoutProvider({
          checkoutId: checkout.id,
          provider: 'square_terminal',
          wsId: checkout.wsId,
        });
        const terminalCheckout = await createInventorySquareTerminalCheckout({
          checkoutId: checkout.id,
          deviceId: terminalDeviceId,
          wsId: checkout.wsId,
        });
        const nextUrl = `${getStorefrontUrl(request).replace(/\/$/u, '')}/${slug}/orders/${publicToken}`;
        await recordCheckoutAnalyticsEvent(privateRpc, {
          checkoutId: checkout.id,
          customerAuthUid: checkoutPayload.customerAuthUid,
          eventType: 'checkout_created',
          metadata: {
            checkoutMode: 'square_terminal',
            squareDeviceId: terminalDeviceId,
          },
          storefront: storefrontPayload.storefront,
        });

        return NextResponse.json(
          {
            checkout: terminalCheckout.checkout,
            checkoutMode: 'square_terminal',
            checkoutUrl: nextUrl,
            nextUrl,
            squareCheckout: terminalCheckout.squareCheckout,
          },
          { status: 201 }
        );
      } catch (error) {
        const { error: releaseError } = await privateRpc.rpc(
          'release_inventory_checkout_session',
          {
            p_checkout_id: checkout.id,
            p_ws_id: checkout.wsId,
          }
        );

        if (releaseError) {
          console.error(
            'Failed to release inventory checkout after Square error',
            releaseError
          );
        }
        revalidatePublicStorefront(slug);
        await recordCheckoutAnalyticsEvent(privateRpc, {
          checkoutId: checkout.id,
          customerAuthUid: checkoutPayload.customerAuthUid,
          eventType: 'checkout_failed',
          metadata: { checkoutMode: 'square_terminal' },
          storefront: storefrontPayload.storefront,
        });

        console.error('Failed to prepare Square inventory checkout', error);
        return NextResponse.json(
          {
            message:
              error instanceof Error && error.message
                ? error.message
                : 'Failed to prepare Square Terminal checkout',
          },
          { status: 409 }
        );
      }
    }

    if (checkoutMode === 'square_pos') {
      try {
        await markCheckoutProvider({
          checkoutId: checkout.id,
          provider: 'square_pos',
          wsId: checkout.wsId,
        });
        const storefrontUrl = getStorefrontUrl(request).replace(/\/$/u, '');
        const nextUrl = `${storefrontUrl}/${slug}/orders/${publicToken}`;
        const callbackUrl = new URL(
          '/api/v1/inventory/square/pos/callback',
          INVENTORY_APP_URL
        ).toString();
        const posCheckout = await createInventorySquarePosCheckout({
          callbackUrl,
          checkoutId: checkout.id,
          fallbackUrl: nextUrl,
          wsId: checkout.wsId,
        });
        await recordCheckoutAnalyticsEvent(privateRpc, {
          checkoutId: checkout.id,
          customerAuthUid: checkoutPayload.customerAuthUid,
          eventType: 'checkout_created',
          metadata: { checkoutMode: 'square_pos' },
          storefront: storefrontPayload.storefront,
        });

        return NextResponse.json(
          {
            checkout: posCheckout.checkout,
            checkoutMode: 'square_pos',
            checkoutUrl: nextUrl,
            nextUrl,
            squarePos: posCheckout.launch,
          },
          { status: 201 }
        );
      } catch (error) {
        const { error: releaseError } = await privateRpc.rpc(
          'release_inventory_checkout_session',
          {
            p_checkout_id: checkout.id,
            p_ws_id: checkout.wsId,
          }
        );
        if (releaseError) {
          console.error(
            'Failed to release inventory checkout after Square POS error',
            releaseError
          );
        }
        revalidatePublicStorefront(slug);
        await recordCheckoutAnalyticsEvent(privateRpc, {
          checkoutId: checkout.id,
          customerAuthUid: checkoutPayload.customerAuthUid,
          eventType: 'checkout_failed',
          metadata: { checkoutMode: 'square_pos' },
          storefront: storefrontPayload.storefront,
        });
        console.error('Failed to prepare Square POS checkout', error);
        return NextResponse.json(
          {
            message:
              error instanceof Error && error.message
                ? error.message
                : 'Failed to prepare Square POS checkout',
          },
          { status: 409 }
        );
      }
    }

    try {
      const polarCheckout = await createInventoryPolarCheckout({
        checkout,
        storefrontSlug: slug,
        storefrontUrl: getStorefrontUrl(request),
      });
      const refreshedCheckout =
        (await getCheckoutByPublicToken(publicToken)) ?? checkout;
      await recordCheckoutAnalyticsEvent(privateRpc, {
        checkoutId: checkout.id,
        customerAuthUid: checkoutPayload.customerAuthUid,
        eventType: 'checkout_created',
        metadata: { checkoutMode: 'polar' },
        storefront: storefrontPayload.storefront,
      });

      return NextResponse.json(
        {
          checkout: refreshedCheckout,
          checkoutUrl: polarCheckout.checkoutUrl,
        },
        { status: 201 }
      );
    } catch (error) {
      const { error: releaseError } = await privateRpc.rpc(
        'release_inventory_checkout_session',
        {
          p_checkout_id: checkout.id,
          p_ws_id: checkout.wsId,
        }
      );

      if (releaseError) {
        console.error(
          'Failed to release inventory checkout after Polar error',
          releaseError
        );
      }
      revalidatePublicStorefront(slug);
      await recordCheckoutAnalyticsEvent(privateRpc, {
        checkoutId: checkout.id,
        customerAuthUid: checkoutPayload.customerAuthUid,
        eventType: 'checkout_failed',
        metadata: { checkoutMode: 'polar' },
        storefront: storefrontPayload.storefront,
      });

      console.error('Failed to create Polar inventory checkout', error);
      return NextResponse.json(
        {
          message:
            error instanceof Error && error.message
              ? error.message
              : 'Failed to create Polar checkout',
        },
        { status: 409 }
      );
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { message: 'Invalid checkout payload', errors: error.issues },
        { status: 400 }
      );
    }

    if (error instanceof CheckoutItemUnavailableError) {
      return NextResponse.json(
        { code: error.code, message: error.message },
        { status: 409 }
      );
    }

    if (error instanceof SimulatedCheckoutPriceError) {
      return NextResponse.json({ message: error.message }, { status: 409 });
    }

    console.error('Failed to create inventory checkout', error);
    return NextResponse.json(
      { message: 'Failed to create checkout' },
      { status: 500 }
    );
  }
}
