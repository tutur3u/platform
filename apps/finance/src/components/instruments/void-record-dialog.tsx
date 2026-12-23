'use client';

import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { instrumentsUrl } from './api';
import { FormError } from './form-error';
import { InstrumentDialog } from './instrument-dialog';
import { useInstrumentFormat } from './use-instrument-format';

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
  const { day, t } = useInstrumentFormat();
  if (!target) return null;
  return (
    <InstrumentDialog
      open
      onOpenChange={rest.onOpenChange}
      title={t(`void.${target.kind}_title`, { date: day(target.date) })}
      description={t(`void.${target.kind}_description`)}
    >
      <VoidRecordActions key={target.recordId} target={target} {...rest} />
    </InstrumentDialog>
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
      <FormError message={error} />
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
