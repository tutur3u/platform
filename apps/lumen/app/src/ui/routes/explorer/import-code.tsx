import { Code, CodeXml } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { ImportReport } from '../../../mind/import-report';
import { leaveCode, useMindChanged } from '../../import-page-api';
import { useImportWords } from './import-parts';
import { RemovalNumbers, useRemoval } from './removal';

/** Asks once whether the code of a source is read too, and lets the person take a yes back. */
export function ImportCode({ report: { source, code }, busy, paused, onRead }: { report: ImportReport; busy: boolean; /** Autopilot is. */ paused: boolean; onRead: () => void }) {
  const { t, number, errorMessage } = useImportWords();
  const changed = useMindChanged();
  const [sending, setSending] = useState(false);
  const leave = async () => {
    setSending(true);
    try { await leaveCode(source.id); } catch (error) { toast.error(errorMessage(error)); }
    await changed();
    setSending(false);
  };
  if (source.undone || (!code.asks && !code.records)) return null;
  return (
    <section aria-label={t('code.title')} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4 text-sm">
      <CodeXml aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="font-medium wrap-anywhere">{code.asks ? t('code.askIn', { name: source.name }) : t('code.records', { n: number(code.records) })}</h3>
        <p className="text-muted-foreground">{code.asks ? `${t('code.count', { n: number(code.waiting) })} ${t('code.askHint')}${paused ? ` ${t('code.pausedHint')}` : ''}` : t(code.reads ? 'code.recordsHint' : 'code.restHint')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {code.asks && <>
          <Button size="sm" variant="ghost" disabled={busy || sending} onClick={() => void leave()}>{t('code.leave')}</Button>
          <Button size="sm" variant="outline" disabled={busy || sending} onClick={onRead}><Code aria-hidden="true" />{t('read.code')}</Button>
        </>}
        {code.records > 0 && <TakeOut id={source.id} name={source.name} />}
      </div>
    </section>
  );
}

/** Asks before the records that came from code are deleted together. */
function TakeOut({ id, name }: { id: string; name: string }) {
  const { t, errorMessage } = useImportWords();
  const changed = useMindChanged();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const removal = useRemoval(id, open, 'code');
  const take = async () => {
    setBusy(true);
    try {
      if (await removal.run((seen) => leaveCode(id, seen))) setOpen(false);
    } catch (error) { toast.error(errorMessage(error)); setOpen(false); }
    await changed();
    setBusy(false);
  };
  return <>
    <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t('code.takeOut')}</Button>
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('code.takeOutTitle', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('code.takeOutBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <RemovalNumbers id={id} removal={removal} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction disabled={busy || !removal.ready} onClick={(event) => { event.preventDefault(); void take(); }}>{t('code.takeOut')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
