'use client';

import { AlertCircle, CheckCircle, Loader2, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Separator } from '@tuturuuu/ui/separator';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { Plan } from './billing-client';

interface SubscriptionConfirmationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentPlan: Plan;
  onConfirm: (subscriptionId: string) => Promise<void>;
}

export default function SubscriptionConfirmationDialog({
  open,
  onOpenChange,
  currentPlan,
  onConfirm,
}: SubscriptionConfirmationDialogProps) {
  const t = useTranslations('billing');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (!currentPlan.id) {
      setError(t('invalid-plan-id'));
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      await onConfirm(currentPlan.id);
      onOpenChange(false);
    } catch (err) {
      console.error('Error changing subscription:', err);
      setError(t('subscription-change-failed'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancel = () => {
    if (!isLoading) {
      setError(null);
      onOpenChange(false);
    }
  };

  const isCancelAction = !currentPlan.cancelAtPeriodEnd;
  const date = currentPlan.nextBillingDate;
  const strong = (chunks: ReactNode) => (
    <span className="font-semibold text-foreground">{chunks}</span>
  );

  return (
    <Dialog open={open} onOpenChange={handleCancel}>
      <DialogContent className="max-w-md" closeLabel={t('close')}>
        {/* Header with Icon */}
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-full ${
                isCancelAction ? 'bg-dynamic-red/10' : 'bg-dynamic-green/10'
              }`}
            >
              {isCancelAction ? (
                <X className="h-6 w-6 text-dynamic-red" />
              ) : (
                <CheckCircle className="h-6 w-6 text-dynamic-green" />
              )}
            </div>
            <div className="flex-1">
              <DialogTitle className="font-bold text-xl">
                {isCancelAction
                  ? t('cancel-subscription')
                  : t('reactivate-subscription')}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {isCancelAction
                  ? t('cancel-subscription-confirm')
                  : t('reactivate-subscription-description')}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Separator />

        {/* Information Section */}
        <div className="space-y-4">
          {/* Plan Info */}
          <div className="rounded-lg border border-border/50 bg-muted/30 p-4">
            <p className="mb-2 font-medium text-muted-foreground text-sm">
              {t('current-plan-label')}
            </p>
            <p className="font-semibold text-lg">{currentPlan.name}</p>
          </div>

          {/* What Happens Next */}
          <div
            className={`rounded-lg border-2 p-4 ${
              isCancelAction
                ? 'border-dynamic-orange/50 bg-dynamic-orange/10 dark:bg-dynamic-orange/20'
                : 'border-dynamic-green/50 bg-dynamic-green/10 dark:bg-dynamic-green/20'
            }`}
          >
            <div className="mb-2 flex items-start gap-2">
              <AlertCircle
                className={`mt-0.5 h-5 w-5 shrink-0 ${
                  isCancelAction ? 'text-dynamic-orange' : 'text-dynamic-green'
                }`}
              />
              <div className="flex-1">
                <p
                  className={`mb-2 font-semibold text-sm ${
                    isCancelAction
                      ? 'text-dynamic-orange'
                      : 'text-dynamic-green'
                  }`}
                >
                  {t('what-happens-next')}
                </p>
                <ul className="space-y-2 text-muted-foreground text-sm">
                  {isCancelAction ? (
                    <>
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-orange" />
                        <span>
                          {t.rich('cancellation-active-until', {
                            date,
                            strong,
                          })}
                        </span>
                      </li>
                      {currentPlan.status !== 'past_due' && (
                        <li className="flex items-start gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-orange" />
                          <span>{t('cancellation-keep-features')}</span>
                        </li>
                      )}
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-orange" />
                        <span>
                          {t('cancellation-free-plan-after', { date })}
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-orange" />
                        <span>{t('cancellation-no-charges')}</span>
                      </li>
                    </>
                  ) : (
                    <>
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-green" />
                        <span>{t('reactivation-immediate')}</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-green" />
                        <span>{t('reactivation-keep-features')}</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-green" />
                        <span>
                          {t.rich('reactivation-next-billing', {
                            date,
                            strong,
                          })}
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-dynamic-green" />
                        <span>{t('reactivation-billing-resumes')}</span>
                      </li>
                    </>
                  )}
                </ul>
              </div>
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div className="flex items-start gap-3 rounded-lg border-2 border-dynamic-red/50 bg-dynamic-red/10 p-4 dark:bg-dynamic-red/20">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-dynamic-red" />
              <p className="text-dynamic-red text-sm">{error}</p>
            </div>
          )}
        </div>

        <Separator />

        {/* Footer Actions */}
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel} disabled={isLoading}>
            {t('close')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isLoading}
            className={`text-background hover:text-background/90 ${
              isCancelAction
                ? 'bg-dynamic-red hover:bg-dynamic-red/90'
                : 'bg-dynamic-green hover:bg-dynamic-green/90'
            }`}
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('processing')}
              </>
            ) : isCancelAction ? (
              <>
                <X className="h-4 w-4" />
                {t('cancel-subscription')}
              </>
            ) : (
              <>
                <CheckCircle className="h-4 w-4" />
                {t('reactivate-subscription')}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
