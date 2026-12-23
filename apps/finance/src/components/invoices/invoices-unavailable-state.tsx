'use client';

import { FileText, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useTransition } from 'react';

/**
 * Shown when the Invoices setting could not be read. It offers no enable
 * action, because the workspace may have turned Invoices off on purpose.
 */
export function InvoicesUnavailableState() {
  const t = useTranslations('finance-invoices-module');
  const router = useRouter();
  const [isRetrying, startRetry] = useTransition();

  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-xl items-center px-4 py-10">
      <section
        className="w-full rounded-2xl bg-card p-6 text-center shadow-elevation-1 ring-1 ring-border sm:p-8"
        data-testid="finance-invoices-unavailable"
        role="alert"
      >
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <FileText className="size-6" />
        </div>
        <h1 className="mt-4 font-semibold text-lg">{t('unavailable_title')}</h1>
        <p className="mt-2 text-muted-foreground text-sm">
          {t('unavailable_description')}
        </p>
        <Button
          className="mt-6"
          disabled={isRetrying}
          onClick={() => startRetry(() => router.refresh())}
        >
          {isRetrying ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('retry')}
        </Button>
      </section>
    </main>
  );
}
