'use client';

import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { instrumentsUrl } from './api';

export interface VoidTarget {
  kind: 'coupon' | 'disposal' | 'lot';
  lotId: string;
  /** The coupon or disposal; the lot's own id when the lot is voided. */
  recordId: string;
  /** The day the record is dated, shown so the right one is confirmed. */
  date: string;
}

const REQUESTS = {
  coupon: (id: string) => ({ body: { coupon_id: id }, path: '/coupons' }),
  disposal: (id: string) => ({ body: { disposal_id: id }, path: '/dispose' }),
  lot: () => ({ body: undefined, path: '' }),
};

interface VoidRecordDialogProps {
  target: VoidTarget | null;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  onVoided: () => Promise<void>;
}

export function VoidRecordDialog({ target, ...rest }: VoidRecordDialogProps) {
  const t = useTranslations('finance-instruments');
  if (!target) return null;
  return (
    <Dialog open onOpenChange={rest.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(`void.${target.kind}_title`, { date: target.date })}
          </DialogTitle>
          <DialogDescription>
            {t(`void.${target.kind}_description`)}
          </DialogDescription>
        </DialogHeader>
        <VoidRecordActions key={target.recordId} target={target} {...rest} />
      </DialogContent>
    </Dialog>
  );
}

function VoidRecordActions({
  target,
  onOpenChange,
  wsId,
  onVoided,
}: VoidRecordDialogProps & { target: VoidTarget }) {
  const t = useTranslations('finance-instruments');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmVoid() {
    setSubmitting(true);
    setError(null);
    try {
      const { body, path } = REQUESTS[target.kind](target.recordId);
      const res = await fetch(
        instrumentsUrl(wsId, `lots/${target.lotId}${path}`),
        {
          method: 'DELETE',
          ...(body && {
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
          }),
        }
      );
      if (!res.ok) {
        const reply = await res.json();
        setError(reply?.message ?? t('errors.action_failed'));
        return;
      }
      onOpenChange(false);
      await onVoided();
    } catch {
      setError(t('errors.action_failed'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
        >
          {t('actions.cancel')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={submitting}
          onClick={() => void confirmVoid()}
        >
          {t(`void.${target.kind}_action`)}
        </Button>
      </DialogFooter>
    </>
  );
}
