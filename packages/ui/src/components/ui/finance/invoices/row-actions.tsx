'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Eye } from '@tuturuuu/icons';
import { InternalApiError } from '@tuturuuu/internal-api';
import { deleteInvoice, restoreInvoice } from '@tuturuuu/internal-api/finance';
import type { Invoice } from '@tuturuuu/types/primitives/Invoice';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import type { Row } from '@tuturuuu/ui/custom/tables/data-table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { invalidateInvoiceMutationQueries } from './query-invalidation';

type DeleteInvoiceAction = (
  wsId: string,
  invoiceId: string
) => Promise<{ success: boolean; message?: string }>;

const LINK_TEXTS: Record<string, string> = {
  INVOICE_PAYMENT_HAS_DEBT: 'ws-invoices.delete_linked_debt',
  INVOICE_PAYMENT_HAS_SALE: 'ws-invoices.delete_linked_sale',
  INVOICE_PAYMENT_HAS_TRANSFER: 'ws-invoices.delete_linked_transfer',
};

interface InvoiceRowActionsProps {
  row: Row<Invoice>;
  href?: string;
  canDeleteInvoices?: boolean;
  canRestoreInvoices?: boolean;
  deleteInvoiceAction?: DeleteInvoiceAction;
}

export function InvoiceRowActions({
  row,
  href,
  canDeleteInvoices = false,
  canRestoreInvoices = false,
  deleteInvoiceAction,
}: InvoiceRowActionsProps) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const data = row.original;
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDeleteInvoice = async () => {
    if (!canDeleteInvoices) {
      toast.error(t('common.insufficient_permissions'));
      return;
    }

    if (!data.ws_id || !data.id) {
      toast.error(t('ws-invoices.failed_delete_invoice'));
      return;
    }

    setIsDeleting(true);
    try {
      const result = deleteInvoiceAction
        ? await deleteInvoiceAction(data.ws_id, data.id)
        : { success: true, ...(await deleteInvoice(data.ws_id, data.id)) };

      if (result.success) {
        await invalidateInvoiceMutationQueries(queryClient, data.ws_id);
        toast.success(t('ws-invoices.invoice_deleted'), {
          action:
            deleteInvoiceAction || !canRestoreInvoices
              ? undefined
              : {
                  label: t('ws-invoices.recovery_undo'),
                  onClick: async () => {
                    try {
                      await restoreInvoice(data.ws_id!, data.id!);
                      await invalidateInvoiceMutationQueries(
                        queryClient,
                        data.ws_id!
                      );
                      toast.success(t('ws-invoices.recovery_success'));
                      router.refresh();
                    } catch {
                      toast.error(t('ws-invoices.recovery_error'));
                    }
                  },
                },
        });
        router.refresh();
      } else {
        toast.error(result.message || t('ws-invoices.failed_delete_invoice'));
      }
    } catch (error) {
      toast.error(
        t(
          error instanceof InternalApiError && error.status === 409
            ? (LINK_TEXTS[error.code ?? ''] ??
                'ws-invoices.delete_linked_records')
            : error instanceof InternalApiError && error.status === 503
              ? 'ws-invoices.delete_unavailable'
              : 'ws-invoices.failed_delete_invoice'
        )
      );
    } finally {
      setIsDeleting(false);
    }
  };

  if (!data.id || !data.ws_id) return null;

  return (
    <div className="flex items-center justify-end gap-2">
      {href && (
        <Link href={href}>
          <Button>
            <Eye className="h-5 w-5" />
            {t('common.view')}
          </Button>
        </Link>
      )}

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="flex h-8 w-8 p-0 data-[state=open]:bg-muted"
          >
            <Ellipsis className="h-4 w-4" />
            <span className="sr-only">{t('common.open_menu')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuSeparator />
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <DropdownMenuItem
                onSelect={(e) => e.preventDefault()}
                disabled={!canDeleteInvoices || isDeleting}
              >
                {t('common.delete')}
              </DropdownMenuItem>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('common.confirm_delete_title')}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('ws-invoices.confirm_delete_invoice')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDeleteInvoice}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={isDeleting}
                >
                  {isDeleting ? t('common.deleting') : t('common.delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
