import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useState } from 'react';
import type { Source } from '../../../mind/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { useMindChanged } from '../../mind-api';
import { RemovalNumbers, useRemoval } from './removal';

/** Asks before a source is disconnected, and whether its records go too. */
export function DisconnectSource({ source, open, onOpenChange, onDone }: { source: Source; open: boolean; onOpenChange: (open: boolean) => void; onDone?: () => void }) {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  const [withRecords, setWithRecords] = useState(false);
  const [busy, setBusy] = useState(false);
  const removal = useRemoval(source.id, open && withRecords);
  // Every way of closing takes the tick away, so records only go when it was set for this very question.
  useEffect(() => { if (!open) setWithRecords(false); }, [open]);
  /** Leaves the page of the source before anything is asked for again, since that source is gone. */
  const disconnect = async () => {
    const send = (query = '') => api(`/api/mind/sources/${source.id}${query}`, { method: 'DELETE' });
    setBusy(true);
    try {
      const done = withRecords ? await removal.run((seen) => send(`?records=true&seen=${seen}`)) : (await send(), true);
      if (done) { onOpenChange(false); onDone?.(); }
    } catch (error) { toast.error(errorMessage(error)); onOpenChange(false); }
    setBusy(false);
    await changed();
  };
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('auto.removeTitle', { name: source.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('auto.removeBody')}{source.undone && ` ${t('undo.leave')}`}</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={withRecords} onCheckedChange={(on) => setWithRecords(on === true)} />{t('auto.removeRecords')}</label>
        {withRecords && <RemovalNumbers id={source.id} removal={removal} />}
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction disabled={busy || (withRecords && !removal.ready)} onClick={(event) => { event.preventDefault(); void disconnect(); }}>{t('auto.remove')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
