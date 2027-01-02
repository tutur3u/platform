'use client';

import { useMutation } from '@tanstack/react-query';
import { createPaySubscriptionCheckout } from '@tuturuuu/internal-api';
import { PolarEmbedCheckout } from '@tuturuuu/payment/polar/checkout/embed';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import type { PropsWithChildren } from 'react';
import { useEffect, useState } from 'react';
import { isPlanPurchasesPausedError } from '@/lib/plan-purchases-paused';

const CHECKOUT_LOAD_TIMEOUT_MS = 30_000;

/**
 * Opens the checkout over the page. Its promise stays pending when the checkout
 * page never loads, so this gives up after a while and takes the overlay away.
 */
async function openCheckout(
  ...args: Parameters<typeof PolarEmbedCheckout.create>
) {
  const before = new Set(document.body.children);
  const opening = PolarEmbedCheckout.create(...args);
  const overlay = [...document.body.children].filter(
    (element) => !before.has(element)
  );
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      opening,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Checkout did not load in time')),
          CHECKOUT_LOAD_TIMEOUT_MS
        );
      }),
    ]);
  } catch (error) {
    for (const element of overlay) {
      // The spinner is only hidden: the checkout removes it itself later.
      if (element instanceof HTMLIFrameElement) element.remove();
      else (element as HTMLElement).style.display = 'none';
    }
    document.body.classList.remove('polar-no-scroll');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

interface PurchaseLinkProps {
  subscriptionId: string | null;
  productId: string | null;
  wsId: string;
  customerEmail?: string;
  checkoutCurrency?: 'usd' | 'vnd';
  className?: string;
  onCheckoutOpened?: () => void;
  /** Called when user wants to change an existing subscription. If provided, opens in-app dialog instead of external portal */
  onPlanChange?: () => void;
}

export default function PurchaseLink({
  subscriptionId,
  productId,
  wsId,
  className,
  checkoutCurrency,
  children,
  onCheckoutOpened,
  onPlanChange,
}: PropsWithChildren<PurchaseLinkProps>) {
  const t = useTranslations('billing');
  const locale = useLocale();
  const { resolvedTheme } = useTheme();
  const [checkoutInstance, setCheckoutInstance] =
    useState<PolarEmbedCheckout | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      // Create new checkout session for new subscriptions
      const data = await createPaySubscriptionCheckout(subscriptionId!, {
        wsId,
        productId: productId!,
        currency: checkoutCurrency,
        locale,
      });
      return { type: 'checkout' as const, data };
    },
    onSuccess: async (result) => {
      if (!result.data.url) throw new Error('Checkout address is missing');

      // Open checkout for new subscriptions
      const checkout = await openCheckout(result.data.url, {
        theme: resolvedTheme === 'dark' ? 'dark' : 'light',
        onLoaded: () => onCheckoutOpened?.(),
      });

      setCheckoutInstance(checkout);
    },
    onError: (error) => {
      if (isPlanPurchasesPausedError(error)) {
        toast.info(t('plan-purchases-paused'));
        return;
      }
      console.error('Error processing request:', error);
      toast.error(t('checkout-failed'));
    },
  });

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    // If onPlanChange is provided and there's an existing subscription,
    // call the callback directly instead of using mutation
    if (onPlanChange) {
      onPlanChange();
      return;
    }
    mutation.mutate();
  };

  // Clean up checkout instance on unmount
  useEffect(() => {
    return () => {
      if (checkoutInstance) {
        setCheckoutInstance(null);
      }
    };
  }, [checkoutInstance]);

  return (
    <Button
      onClick={handleClick}
      className={className}
      disabled={mutation.isPending}
    >
      {mutation.isPending ? t('proceeding') : children}
    </Button>
  );
}
