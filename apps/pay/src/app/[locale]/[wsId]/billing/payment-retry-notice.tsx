'use client';

import { useMutation } from '@tanstack/react-query';
import { AlertCircle, ExternalLink, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { getWorkspaceCustomerPortalUrl } from './actions';

/**
 * Shown while the provider retries a failed payment. It names no date: when the
 * next attempt runs is the provider's decision.
 */
export default function PaymentRetryNotice({ wsId }: { wsId: string }) {
  const t = useTranslations('billing');
  const openPortal = useMutation({
    mutationFn: () => getWorkspaceCustomerPortalUrl(wsId),
    onSuccess: (result) => {
      if (!result.success || !result.data?.url) {
        toast.error(t('failed-to-open-customer-portal'));
        return;
      }
      const url = new URL(result.data.url);
      url.pathname += '/settings';
      window.location.assign(url.toString());
    },
    onError: () => {
      toast.error(t('failed-to-open-customer-portal'));
    },
  });

  return (
    <div
      role="status"
      className="mb-6 flex flex-col gap-4 rounded-xl border border-dynamic-red/30 bg-dynamic-red/10 p-4 sm:flex-row sm:items-center"
    >
      <AlertCircle className="h-5 w-5 shrink-0 text-dynamic-red" />
      <div className="flex-1">
        <p className="font-semibold">{t('payment-failed-title')}</p>
        <p className="text-muted-foreground text-sm">
          {t('payment-failed-description')}
        </p>
      </div>
      <Button
        disabled={openPortal.isPending}
        onClick={() => openPortal.mutate()}
      >
        {openPortal.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ExternalLink className="h-4 w-4" />
        )}
        {t('payment-failed-action')}
      </Button>
    </div>
  );
}
