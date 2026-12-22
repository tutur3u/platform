import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useFinanceHref } from '../finance-route-context';
import { useFinanceDeleteError } from '../use-finance-delete-error';

/**
 * Says why a transaction was not deleted. The server names the invoice only for
 * people who may view it; they also get a link to it.
 */
export function useTransactionDeleteErrorToast(wsId?: string) {
  const t = useTranslations();
  const financeHref = useFinanceHref();
  const deleteErrorText = useFinanceDeleteError();

  return (error: unknown, fallback: string) => {
    const invoiceId =
      error && typeof error === 'object' && 'invoiceId' in error
        ? error.invoiceId
        : undefined;

    toast.error(deleteErrorText(error, fallback), {
      action:
        wsId && typeof invoiceId === 'string' ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`/${wsId}${financeHref(`/invoices/${invoiceId}`)}`}>
              {t('ws-transactions.open_invoice')}
            </Link>
          </Button>
        ) : undefined,
    });
  };
}
