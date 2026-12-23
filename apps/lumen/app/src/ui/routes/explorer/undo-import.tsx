import { Square, Undo2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import type { Undone } from '../../../mind/put-back';
import type { Source } from '../../../mind/types';
import { ApiError, api } from '../../api';
import { useDates } from '../../components/date-text';
import { useMindChanged } from '../../mind-api';
import { ReadBar, useImportWords } from './import-parts';
import { RemovalNumbers, useRemoval } from './removal';

/** Asks before the records of an import are deleted together. The source stays, with the way back. */
export function UndoImport({ source }: { source: Source }) {
  const { t, errorMessage } = useImportWords();
  const changed = useMindChanged();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const removal = useRemoval(source.id, open);
  const undo = async () => {
    setBusy(true);
    try {
      if (await removal.run((seen) => api(`/api/mind/sources/${source.id}/undo`, { method: 'POST', body: { seen } }))) setOpen(false);
    } catch (error) { toast.error(errorMessage(error)); setOpen(false); }
    setBusy(false);
    await changed();
  };
  return <>
    <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Undo2 aria-hidden="true" />{t('undo.do')}</Button>
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('undo.title', { name: source.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('undo.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <RemovalNumbers id={source.id} removal={removal} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction disabled={busy || !removal.ready || !removal.plan?.deleted} onClick={(event) => { event.preventDefault(); void undo(); }}>{t('undo.do')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}

/** Says once that the records are back, also when they came back while the person looked at something else on the page. */
export function useCameBack(undone: Undone | null) {
  const { t, number } = useImportWords();
  const changed = useMindChanged();
  const waiting = useRef<{ n: number; lost: number } | null>(null);
  useEffect(() => {
    if (undone) { waiting.current = undone.back ? { n: undone.back.total, lost: undone.lost } : null; return; }
    if (!waiting.current) return;
    const { n, lost } = waiting.current;
    waiting.current = null;
    const said = t(lost ? 'undo.lost' : 'undo.isBack', { n: number(n), lost: number(lost) });
    if (lost) toast.warning(said); else toast.success(said);
    void changed();
  }, [undone]);
  /** For a few records the work is over before the page asks again. */
  return ({ restorable, lost }: Undone) => { waiting.current = { n: restorable, lost }; };
}

/** Says that the import was undone, and puts its records back. */
export function UndoneNotice({ source, undone, onStart }: { source: Source; undone: Undone; onStart: (undone: Undone) => void }) {
  const { t, number, errorMessage } = useImportWords();
  const dates = useDates();
  const changed = useMindChanged();
  const [busy, setBusy] = useState(false);
  const { back, restorable, lost, since } = undone;
  const send = async (path: string) => {
    setBusy(true);
    try {
      await api(`/api/mind/sources/${source.id}/${path}`, { method: 'POST', body: {} });
      if (path === 'put-back') onStart(undone);
    } catch (error) { toast.error(errorMessage(error)); }
    await changed();
    setBusy(false);
  };
  if (back) return (
    <div className="space-y-2 rounded-lg border bg-muted px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-48 tabular-nums">{t('undo.returning', { done: number(back.done), total: number(back.total) })}</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void send('put-back/stop')}><Square aria-hidden="true" />{t('undo.stop')}</Button>
      </div>
      <div role="progressbar" aria-label={t('undo.back')} aria-valuemin={0} aria-valuemax={back.total} aria-valuenow={back.done}><ReadBar parts={{ done: back.done, waiting: back.total - back.done }} /></div>
      <p className="text-muted-foreground">{t('undo.returningHint')}</p>
    </div>
  );
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted px-4 py-3 text-sm">
      <Undo2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-48">
        <p>{t('undo.done', { time: dates.full(undone.at, 'minutes'), n: number(undone.deleted) })}</p>
        {undone.error ? <p role="alert">{t('undo.failed')} {errorMessage(new ApiError(undone.error))}</p> : undone.begun && <p>{t('undo.half')}</p>}
        {(since > 0 || lost > 0) && <ul className="text-muted-foreground">
          <li>{t('undo.less', { n: number(restorable) })}</li>
          {since > 0 && <li>{t('undo.since', { n: number(since) })}</li>}
          {lost > 0 && <li>{t('undo.cleaned', { n: number(lost) })}</li>}
        </ul>}
      </div>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void send('put-back')}>{t('undo.back')}</Button>
    </div>
  );
}
