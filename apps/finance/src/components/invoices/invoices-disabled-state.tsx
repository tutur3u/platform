'use client';

import { useMutation } from '@tanstack/react-query';
import { FileText, Loader2 } from '@tuturuuu/icons';
import { updateWorkspaceConfig } from '@tuturuuu/internal-api/workspace-configs';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FINANCE_INVOICES_CONFIG_ID } from '@/lib/invoices-module';

interface InvoicesDisabledStateProps {
  canEnable: boolean;
  wsId: string;
}

export function InvoicesDisabledState({
  canEnable,
  wsId,
}: InvoicesDisabledStateProps) {
  const t = useTranslations('finance-invoices-module');
  const router = useRouter();
  const enable = useMutation({
    mutationFn: () =>
      updateWorkspaceConfig(wsId, FINANCE_INVOICES_CONFIG_ID, 'true'),
    onSuccess: () => {
      toast.success(t('enabled'));
      router.refresh();
    },
    onError: () => toast.error(t('enable_failed')),
  });

  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-xl items-center px-4 py-10">
      <section
        className="w-full rounded-2xl bg-card p-6 text-center shadow-elevation-1 ring-1 ring-border sm:p-8"
        data-testid="finance-invoices-disabled"
      >
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <FileText className="size-6" />
        </div>
        <h1 className="mt-4 font-semibold text-lg">{t('disabled_title')}</h1>
        <p className="mt-2 text-muted-foreground text-sm">
          {canEnable
            ? t('disabled_description_admin')
            : t('disabled_description_member')}
        </p>
        {canEnable ? (
          <Button
            className="mt-6"
            disabled={enable.isPending}
            onClick={() => enable.mutate()}
          >
            {enable.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : null}
            {t('enable')}
          </Button>
        ) : null}
      </section>
    </main>
  );
}
