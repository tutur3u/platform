'use client';

import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import { useQueryClient } from '@tanstack/react-query';
import { CreditCard, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { selectableWallets } from '../../wallets/wallet-archive';
import { invoiceRefusalReason } from '../components/invoice-session';
import { useWallets } from '../hooks';
import { updateInvoiceWithInternalApi } from '../internal-api';
import { invalidateInvoiceMutationQueries } from '../query-invalidation';

interface Props {
  wsId: string;
  invoiceId: string;
  initialNotice: string | null;
  initialNote: string | null;
  initialWalletId: string | null;
  canChangeFinanceWallets?: boolean;
}

export default function InvoiceEditForm({
  wsId,
  invoiceId,
  initialNotice,
  initialNote,
  initialWalletId,
  canChangeFinanceWallets = true,
}: Props) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: wallets = [], isLoading: walletsLoading } = useWallets(wsId);

  const [notice, setNotice] = useState<string>(initialNotice || '');
  const [note, setNote] = useState<string>(initialNote || '');
  const [walletId, setWalletId] = useState<string>(initialWalletId || '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    try {
      setSaving(true);
      await updateInvoiceWithInternalApi(wsId, invoiceId, {
        notice,
        note,
        wallet_id: walletId || null,
      });

      await invalidateInvoiceMutationQueries(queryClient, wsId);
      toast.success(t('common.saved', { default: 'Saved' }));
      router.refresh();
    } catch (e) {
      toast.error(
        invoiceRefusalReason(e, t) ||
          t('common.error', { default: 'Something went wrong' })
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('ws-invoices.edit_invoice')}</CardTitle>
        <CardDescription>
          {t('ws-invoices.edit_invoice_description')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Content / Notice */}
        <div className="space-y-2">
          <Label htmlFor="invoice-content">{t('ws-invoices.content')}</Label>
          <Textarea
            id="invoice-content"
            value={notice}
            onChange={(e) => setNotice(e.target.value)}
            placeholder={t('ws-invoices.content_placeholder')}
            className="min-h-20"
          />
        </div>

        {/* Notes */}
        <div className="space-y-2">
          <Label htmlFor="invoice-notes">{t('ws-invoices.notes')}</Label>
          <Textarea
            id="invoice-notes"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('ws-invoices.notes_placeholder')}
            className="min-h-15"
          />
        </div>

        {/* Payment Method (Wallet) */}
        <div className="space-y-2">
          <Label htmlFor="wallet-select">{t('ws-wallets.wallet')}</Label>
          <Select
            value={walletId}
            onValueChange={setWalletId}
            disabled={walletsLoading || !canChangeFinanceWallets}
          >
            <SelectTrigger>
              <SelectValue
                placeholder={t('ws-invoices.select_wallet_required')}
              />
            </SelectTrigger>
            <SelectContent>
              {selectableWallets<Wallet>(wallets, [initialWalletId]).map(
                (wallet) => (
                  <SelectItem key={wallet.id} value={wallet.id || 'invalid'}>
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4" />
                      <div className="flex flex-row gap-2">
                        <p className="font-medium">
                          {wallet.name || t('ws-invoices.unnamed_wallet')}
                        </p>
                        <p className="text-muted-foreground text-sm">
                          {wallet.type || 'STANDARD'} -{' '}
                          {wallet.currency || 'USD'}
                        </p>
                      </div>
                    </div>
                  </SelectItem>
                )
              )}
            </SelectContent>
          </Select>
        </div>

        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('common.saving', { default: 'Saving…' })}
              </>
            ) : (
              t('common.save', { default: 'Save' })
            )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
