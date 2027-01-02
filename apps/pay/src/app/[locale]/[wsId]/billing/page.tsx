import { createPolarClient } from '@tuturuuu/payment/polar/server';
import {
  checkManageSubscriptionPermission,
  fetchCreditPacks,
  fetchProducts,
  fetchSubscription,
  fetchWorkspaceOrders,
} from '@tuturuuu/payment-core/billing-helper';
import { getSeatStatus } from '@tuturuuu/payment-core/seat-limits';
import { resolveSatellitePageActor } from '@tuturuuu/satellite/workspace-access';
import {
  getWorkspace,
  isPersonalWorkspace,
} from '@tuturuuu/utils/workspace-helper';
import { format } from 'date-fns';
import { enUS, vi } from 'date-fns/locale';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { arePlanPurchasesOpen } from '@/lib/plan-purchases';
import { getRequiredWorkspaceSeats } from '@/lib/subscription-seats';
import { AiCreditBillingCard } from './ai-credit-billing-card';
import { BillingClient } from './billing-client';
import BillingDetailsCard from './billing-details-card';
import BillingHistory from './billing-history';
import NoSubscriptionMessage from './no-subscription-message';
import PaymentRetryNotice from './payment-retry-notice';

export const metadata: Metadata = {
  title: 'Billing',
  description: 'Manage Billing in your Tuturuuu workspace.',
};

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  await connection();
  const { wsId: id } = await params;
  const { plan } = await searchParams;
  const actor = await resolveSatellitePageActor(['pay', 'platform']);
  if (!actor) return notFound();
  const { admin: sbAdmin, user } = actor;
  const workspace = await getWorkspace(id, { useAdmin: true, user });
  if (!workspace) return notFound();
  const wsId = workspace.id;

  const hasManageSubscriptionPermission =
    await checkManageSubscriptionPermission(sbAdmin, wsId, user.id);

  if (!hasManageSubscriptionPermission) return notFound();

  const polar = createPolarClient();

  const [
    isPersonal,
    subscription,
    products,
    creditPacks,
    seatStatus,
    requiredSeats,
    orders,
    planPurchasesOpen,
    locale,
    t,
  ] = await Promise.all([
    isPersonalWorkspace(wsId),
    fetchSubscription(polar, sbAdmin, wsId), // Try to ensure subscription exists
    fetchProducts(polar),
    fetchCreditPacks(sbAdmin),
    getSeatStatus(sbAdmin, wsId),
    getRequiredWorkspaceSeats(sbAdmin, wsId),
    fetchWorkspaceOrders(sbAdmin, wsId),
    arePlanPurchasesOpen(),
    getLocale(),
    getTranslations('billing'),
  ]);

  // Handle subscription creation failure
  if (!subscription) {
    return <NoSubscriptionMessage wsId={wsId} />;
  }

  const dateLocale = locale === 'vi' ? vi : enUS;
  const formatDate = (date: string) =>
    format(new Date(date), 'd MMM, yyyy', { locale: dateLocale });

  const currentPlan = {
    id: subscription.id,
    productId: subscription.product.id,
    name: subscription.product.name || t('no-plan'),
    tier: subscription.product.tier,
    price: subscription.product.price ?? 0,
    billingCycle: subscription.product.recurring_interval,
    startDate: subscription.createdAt
      ? formatDate(subscription.createdAt)
      : '-',
    nextBillingDate: subscription.currentPeriodEnd
      ? formatDate(subscription.currentPeriodEnd)
      : '-',
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd ?? false,
    status: subscription.status || 'unknown',
    features: subscription.product.description
      ? [subscription.product.description]
      : [t('premium-features')],
    // Seat-based pricing fields
    pricingModel: subscription.product.pricing_model || 'free',
    pricePerSeat: subscription.product.price_per_seat,
    seatCount: subscription.seatCount,
    seatList: subscription.seatList,
    maxSeats: subscription.product.max_seats,
    minSeats: subscription.product.min_seats,
  };

  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      {currentPlan.status === 'past_due' && <PaymentRetryNotice wsId={wsId} />}
      <BillingClient
        wsId={wsId}
        isPersonalWorkspace={isPersonal}
        currentPlan={currentPlan}
        products={products}
        seatStatus={seatStatus}
        requiredSeats={requiredSeats}
        planPurchasesOpen={planPurchasesOpen}
        openPlansOnLoad={
          // Only a product from the fetched catalog opens the plan list.
          typeof plan === 'string' &&
          products.some((product: { id: string }) => product.id === plan)
        }
      />

      <BillingDetailsCard wsId={wsId} />
      <AiCreditBillingCard wsId={wsId} packs={creditPacks} />
      <BillingHistory orders={orders} />
    </div>
  );
}
