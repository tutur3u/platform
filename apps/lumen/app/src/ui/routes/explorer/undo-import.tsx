import { Square, Undo2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import type { CameBack, Undone } from '../../../mind/put-back';
import type { Source } from '../../../mind/types';
import { ApiError, api } from '../../api';
import { useDates } from '../../components/date-text';
import { useMindChanged } from '../../mind-api';
import { ReadBar, useImportWords } from './import-parts';
import { RemovalNumbers, useRemoval } from './removal';

/** Asks before the records of an import are deleted together. The source stays, with the way back. `rest` is for an undo that ended early. */
export function UndoImport({ source, rest = false }: { source: Source; rest?: boolean }) {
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
    <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Undo2 aria-hidden="true" />{t(rest ? 'undo.rest' : 'undo.do')}</Button>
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
export function useCameBack({ undone, cameBack }: { undone: Undone | null; cameBack: CameBack | null }) {
  const { t, number } = useImportWords();
  const changed = useMindChanged();
  const waiting = useRef(false);
  useEffect(() => {
    if (undone) { waiting.current = undone.back !== null; return; }
    if (!waiting.current) return;
    waiting.current = false;
    void changed();
    // Lumen was started again in between and no longer knows how many.
    if (!cameBack) return;
    const { records, lost } = cameBack;
    const said = t(lost ? 'undo.lost' : 'undo.isBack', { n: number(records), lost: number(lost) });
    if (lost) toast.warning(said); else toast.success(said);
  }, [undone]);
  /** For a few records the work is over before the page asks again. */
  return () => { waiting.current = true; };
}

/** Says how far undoing or putting back is, or that the import was undone, and puts its records back. */
export function UndoneNotice({ source, undone, onStart }: { source: Source; undone: Undone; onStart: () => void }) {
  const { t, number, errorMessage } = useImportWords();
  const dates = useDates();
  const changed = useMindChanged();
  const [busy, setBusy] = useState(false);
  const { back, going, leaving, restorable, lost, since } = undone;
  const work = back ?? going;
  const send = async (path: string) => {
    setBusy(true);
    try {
      await api(`/api/mind/sources/${source.id}/${path}`, { method: 'POST', body: {} });
      if (path === 'put-back') onStart();
    } catch (error) { toast.error(errorMessage(error)); }
    await changed();
    setBusy(false);
  };
  if (work) return (
    <div className="space-y-2 rounded-lg border bg-muted px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-48 tabular-nums">{t(back ? 'undo.returning' : 'undo.going', { done: number(work.done), total: number(work.total) })}</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void send(back ? 'put-back/stop' : 'undo/stop')}><Square aria-hidden="true" />{t('undo.stop')}</Button>
      </div>
      <div role="progressbar" aria-label={t(back ? 'undo.back' : leaving ? 'auto.remove' : 'undo.do')} aria-valuemin={0} aria-valuemax={work.total} aria-valuenow={work.done}><ReadBar parts={{ done: work.done, waiting: work.total - work.done }} /></div>
      <p className="text-muted-foreground">{t(back ? 'undo.returningHint' : 'undo.goingHint')}{leaving && ` ${t('undo.leavingHint')}`}</p>
    </div>
  );
  const ended = t(leaving ? 'undo.leavingEnded' : 'undo.ended');
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted px-4 py-3 text-sm">
      <Undo2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-48">
        <p>{leaving ? t('undo.leavingDone', { n: number(undone.deleted) }) : t('undo.done', { time: dates.full(undone.at, 'minutes'), n: number(undone.deleted) })}</p>
        {undone.error ? <p role="alert">{undone.partly ? ended : t('undo.failed')} {errorMessage(new ApiError(undone.error))}</p> : undone.partly ? <p>{ended}</p> : undone.begun && <p>{t('undo.half')}</p>}
        {(since > 0 || lost > 0) && <ul className="text-muted-foreground">
          <li>{t('undo.less', { n: number(restorable) })}</li>
          {since > 0 && <li>{t('undo.since', { n: number(since) })}</li>}
          {lost > 0 && <li>{t('undo.cleaned', { n: number(lost) })}</li>}
        </ul>}
      </div>
      {undone.partly && !leaving && <UndoImport source={source} rest />}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void send('put-back')}>{t('undo.back')}</Button>
    </div>
  );
}
