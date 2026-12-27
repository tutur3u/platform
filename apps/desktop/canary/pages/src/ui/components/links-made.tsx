import { useQuery } from '@tanstack/react-query';
import { Link2, Undo2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { type ReactNode, useId, useRef, useState } from 'react';
import { plainText } from '../../domain/plain-text';
import type { ImprovedLink, MindEvent } from '../../mind/types';
import { useI18n } from '../i18n';
import { runLinksQuery, useUndoLink, useUndoRun } from '../improve-api';
import { RecordLink } from './record-link';

const FIRST = 20;

/** The links one run made as one row, with the way back for all of them. Opened, it names each with its reason and its own way back. */
export function LinksMade({ event: { record, other }, links: { run, total, undoable }, time }: { event: MindEvent; links: NonNullable<MindEvent['links']>; time: ReactNode }) {
  const { t, language, errorMessage } = useI18n();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const id = useId();
  const says = useRef<HTMLDivElement>(null);
  const asks = useRef<HTMLButtonElement>(null);
  const made = useQuery({ ...runLinksQuery(run), enabled: open });
  const undo = useUndoRun();
  const result = undo.data;
  const pair = total === 1 && record && other ? { record, other } : null;
  const takeBack = () => undo.mutate(run, { onSettled: () => says.current?.focus() });
  return (
    <li className="space-y-1 py-2 text-sm">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-6 shrink-0 place-content-center rounded-full bg-muted text-muted-foreground"><Link2 aria-hidden="true" className="size-3.5" /></span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span>{pair ? t('event.linked') : t('improve.made', { n: total.toLocaleString(language) })}</span>
          {pair && <><RecordLink record={pair.record} /><span className="sr-only">{t('improve.with')}</span><Link2 aria-hidden="true" className="size-3 text-muted-foreground" /><RecordLink record={pair.other} /></>}
          <button type="button" aria-expanded={open} aria-controls={id} className="rounded-sm text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground" onClick={() => setOpen(!open)}>
            {t(open ? 'steps.hide' : 'steps.showOne')}</button>
        </div>
        {undoable > 0 && <Button ref={asks} size="sm" variant="ghost" className="h-7 shrink-0" disabled={undo.isPending}
          aria-label={pair ? t('improve.undoFor', { a: pair.record.title || t('records.untitled'), b: pair.other.title || t('records.untitled') }) : undefined}
          onClick={() => { if (pair) takeBack(); else setAsking(true); }}><Undo2 aria-hidden="true" />{pair ? t('mind.undo') : t('improve.undoRun', { n: undoable })}</Button>}
        {time}
      </div>
      <div ref={says} role="status" tabIndex={-1} className="pl-9">
        {result && <p className="text-muted-foreground">{[t('improve.removed', { n: result.undone }), result.kept > 0 && t('improve.kept', { n: result.kept }), result.gone > 0 && t('improve.gone', { n: result.gone })].filter(Boolean).join(' ')}</p>}
      </div>
      {open && <div id={id} className="pl-9">
        {made.error ? <p role="alert">{errorMessage(made.error)}</p> : made.data && <ul className="divide-y rounded-lg border">{made.data.slice(0, all ? undefined : FIRST).map((link) => <Made key={link.id} link={link} />)}</ul>}
        {!all && (made.data?.length ?? 0) > FIRST && <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll(true)}>{t('improve.showAll', { n: total })}</Button>}
      </div>}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent data-asks="" className="max-w-md" onCloseAutoFocus={() => asks.current?.focus()}>
          <DialogTitle>{t('improve.askTitle', { n: undoable })}</DialogTitle>
          <DialogDescription>{t('improve.askBody')}</DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>{t('app.cancel')}</Button>
            <Button onClick={() => { setAsking(false); takeBack(); }}>{t('improve.askDo')}</Button>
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
  if (!record || !other) return <li className="px-3 py-2 text-muted-foreground">{t('improve.state.gone')}</li>;
  const names = { a: record.title || t('records.untitled'), b: other.title || t('records.untitled') };
  return (
    <li ref={row} tabIndex={-1} className="flex items-center gap-3 py-2 pr-2 pl-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2"><RecordLink record={record} /><span className="text-muted-foreground">{link.label || t('improve.with')}</span><RecordLink record={other} /></p>
        {(state !== 'made' || link.reason) && <p className="text-muted-foreground wrap-anywhere">
          {state !== 'made' && <Badge variant="outline" className="mr-1.5">{t(`improve.state.${state}`)}</Badge>}{link.reason && plainText(link.reason)}</p>}
      </div>
      {state !== 'undone' && <Button size="sm" variant="ghost" className="h-8 shrink-0" disabled={undo.isPending} aria-label={t('improve.undoFor', names)} onClick={() => undo.mutate(link, { onSettled: () => row.current?.focus() })}>{t('mind.undo')}</Button>}
    </li>
  );
}
