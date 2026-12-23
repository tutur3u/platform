import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Undo2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { useRef, useState } from 'react';
import { plainText } from '../../../domain/plain-text';
import type { ImprovedLink, ImprovementRun } from '../../../mind/types';
import { ApiError } from '../../api';
import { DateText } from '../../components/date-text';
import { RecordLink } from '../../components/record-link';
import { useI18n } from '../../i18n';
import { runLinksQuery, useUndoLink, useUndoRun } from '../../improve-api';
import { useModelName } from '../../model-choice-api';

/** One run: which model read what, every link it made with its reason, and the way back. */
export function ImproveRun({ run }: { run: ImprovementRun }) {
  const { t, errorMessage } = useI18n();
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const all = useQuery({ ...runLinksQuery(run.id), enabled: open });
  const undo = useUndoRun();
  const says = useRef<HTMLDivElement>(null);
  const asks = useRef<HTMLButtonElement>(null);
  const nameOf = useModelName();
  const links = (open && all.data) || run.links;
  const byDay = run.id.startsWith('day-');
  const result = undo.data;
  const asked = run.steps.filter(({ kind }) => kind !== 'error');
  // What was read, then each model once.
  const read = [run.total > 0 && t('improve.made', { n: run.total }), ...asked.map(({ kind, count }) => t(`event.${kind}`, { n: count })),
    ...new Set(asked.flatMap(({ detail }) => detail ? [nameOf({ provider: '', model: detail })] : []))].filter((text) => !!text);
  return (
    <li className="rounded-xl border bg-card text-sm">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3 pr-2 pl-4">
        <div className="min-w-0 flex-1 basis-60 space-y-0.5 wrap-anywhere">
          <h3 className="font-medium"><DateText value={run.began} clock={byDay ? undefined : 'minutes'} /></h3>
          {read.length > 0 && <p className="text-muted-foreground">{read.join(' · ')}</p>}
          {run.steps.filter(({ kind }) => kind === 'error').map(({ detail }) =>
            <p key={detail} className="flex items-start gap-1.5"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />{detail && /^[a-z_]+$/.test(detail) ? errorMessage(new ApiError(detail)) : t('event.error')}</p>)}
        </div>
        {run.undoable > 0 && <Button ref={asks} size="sm" variant="outline" disabled={undo.isPending} onClick={() => setAsking(true)}><Undo2 aria-hidden="true" />{t('improve.undoRun', { n: run.undoable })}</Button>}
      </div>
      <div ref={says} role="status" tabIndex={-1} className="">
        {result && <p className="border-t px-4 py-3">{[t('improve.removed', { n: result.undone }), result.kept > 0 && t('improve.kept', { n: result.kept }), result.gone > 0 && t('improve.gone', { n: result.gone })].filter(Boolean).join(' ')}</p>}
      </div>
      {links.length > 0 && <ul className="divide-y border-t">{links.map((link) => <Made key={link.id} link={link} />)}</ul>}
      {links.length < run.total && <div className="flex flex-wrap items-center gap-2 border-t p-2">
        <Button size="sm" variant="ghost" disabled={all.isFetching} onClick={() => { if (open) void all.refetch(); else setOpen(true); }}>{t('improve.showAll', { n: run.total })}</Button>
        {all.error && <p role="alert">{errorMessage(all.error)}</p>}</div>}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="max-w-md" onCloseAutoFocus={() => asks.current?.focus()}>
          <DialogTitle>{t('improve.askTitle', { n: run.undoable })}</DialogTitle>
          <DialogDescription>{t('improve.askBody')}</DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>{t('app.cancel')}</Button>
            <Button onClick={() => { setAsking(false); undo.mutate(run.id, { onSettled: () => says.current?.focus() }); }}>{t('improve.askDo')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

function Made({ link }: { link: ImprovedLink }) {
  const { t } = useI18n();
  const undo = useUndoLink();
  const row = useRef<HTMLLIElement>(null);
  const { record, other, state } = link;
  if (!record || !other) return <li className="px-4 py-3 text-muted-foreground">{t('improve.state.gone')}</li>;
  const names = { a: record.title || t('records.untitled'), b: other.title || t('records.untitled') };
  return (
    <li ref={row} tabIndex={-1} className="flex items-center gap-3 py-2 pr-2 pl-4">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2"><RecordLink record={record} /><span className="text-muted-foreground">{link.label || t('improve.with')}</span><RecordLink record={other} /></p>
        {(state !== 'made' || link.reason) && <p className="text-muted-foreground wrap-anywhere">
          {state !== 'made' && <Badge variant="outline" className="mr-1.5">{t(`improve.state.${state}`)}</Badge>}{link.reason && plainText(link.reason)}</p>}
      </div>
      {state !== 'undone' && <Button size="sm" variant="ghost" className="h-8 shrink-0" disabled={undo.isPending} aria-label={t('improve.undoFor', names)} onClick={() => undo.mutate(link, { onSettled: () => row.current?.focus() })}>{t('mind.undo')}</Button>}
    </li>
  );
}
