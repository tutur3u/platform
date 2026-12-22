import { Loading } from '../loading';
import { Pencil, Plus, Trash2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useMemo, useState } from 'react';
import { compact, type Entry, type Kind, type Library, STUDIO_LIMITS } from '../../../studio/types';
import { ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { useStudioWrite } from './api';
import { attribution } from './attribution';
import { draftWrite, reviewDraft, startDraft } from './draft';

type Action = { kind: 'edit'; draft: ReturnType<typeof startDraft> } | { kind: 'delete'; entry: Entry; revision: string };
type EntriesProps = { library: Library; kind: Kind; retry?: () => void };

function useAttribution() {
  const { t, language } = useI18n();
  const date = useMemo(() => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }), [language]);
  return (item: Entry) => attribution(item).map(({ key, at }) => t(key, { date: date.format(at) })).join(' · ');
}

export function Entries({ library, kind, retry }: EntriesProps) {
  const { t } = useI18n();
  const byline = useAttribution();
  const [action, setAction] = useState<Action>();
  const edit = (item?: Entry) => setAction({ kind: 'edit', draft: startDraft(library.revision, item) });
  const close = () => setAction(undefined);
  const write = useStudioWrite(close);
  const entries = library.entries.filter((entry) => entry.kind === kind);
  const pending = write.isPending;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md text-muted-foreground text-sm">{t(`studio.${kind}Hint`)}</p>
        <Button type="button" size="sm" onClick={() => edit()}>
          <Plus aria-hidden="true" />{t(`studio.${kind}New`)}
        </Button>
      </div>
      {!entries.length ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground text-sm">{t(`studio.${kind}Empty`)}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {entries.map((item) => (
            <li key={item.id} className="flex items-start gap-2 p-4">
              <div className="min-w-0 flex-1 space-y-1 text-sm wrap-anywhere">
                <h2 className="font-semibold">{item.title}</h2>
                <p className="whitespace-pre-wrap">{compact(item.body)}</p>
                {compact(item.body) !== item.body && (
                  <details>
                    <summary className="cursor-pointer font-medium text-muted-foreground">{t('studio.full')}</summary>
                    <p className="pt-2 whitespace-pre-wrap">{item.body}</p>
                  </details>
                )}
                <p className="text-muted-foreground text-xs">{byline(item)}</p>
              </div>
              <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                <Button type="button" size="icon" variant="ghost" aria-label={t('studio.edit', { name: item.title })}
                  onClick={() => edit(item)}><Pencil aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label={t('studio.delete', { name: item.title })}
                  onClick={() => setAction({ kind: 'delete', entry: item, revision: library.revision })}><Trash2 aria-hidden="true" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {action?.kind === 'edit' && (
        <Editor kind={kind} initial={action.draft} library={library} retry={retry} close={close} />
      )}
      {action?.kind === 'delete' && (
        <AlertDialog open onOpenChange={(open) => { if (!open && !pending) close(); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="wrap-anywhere">{t('studio.delete', { name: action.entry.title })}</AlertDialogTitle>
              <AlertDialogDescription>{t(action.revision === library.revision ? 'studio.deleteHint' : 'error.studio_stale')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>{t('app.cancel')}</AlertDialogCancel>
              <AlertDialogAction disabled={pending || action.revision !== library.revision} onClick={(event) => {
                event.preventDefault();
                write.mutate({ path: `entries/${action.entry.id}?revision=${action.revision}`, method: 'DELETE' });
              }}>{t('app.delete')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}

function Editor({ kind, initial, library, retry, close }: EntriesProps & {
  initial: ReturnType<typeof startDraft>; close: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const byline = useAttribution();
  const [draft, setDraft] = useState(initial);
  const { item, title, body } = draft;
  const write = useStudioWrite(close);
  const pending = write.isPending;
  const review = reviewDraft(draft, library);
  const stale = write.error instanceof ApiError && write.error.code === 'studio_stale';
  const request = stale ? null : draftWrite(draft, kind, library);
  const resolve = (next: typeof draft) => {
    write.reset();
    setDraft(next);
  };
  const dirty = title !== (item?.title ?? '') || body !== (item?.body ?? '');
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) close(); }}>
      <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{item ? t(`studio.${kind}Edit`) : t(`studio.${kind}New`)}</DialogTitle>
          <DialogDescription>{t(item ? 'studio.revoke' : `studio.${kind}Hint`)}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (request && !pending) write.mutate(request); }}>
          <div className="space-y-2">
            <Label htmlFor={id}>{t('studio.name')}</Label>
            <Input id={id} required value={title} disabled={pending} maxLength={STUDIO_LIMITS.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + '-body'}>{t(`studio.${kind}Body`)}</Label>
            <Textarea id={id + '-body'} value={body} required disabled={pending} maxLength={STUDIO_LIMITS[kind]} rows={6}
              onChange={(event) => setDraft({ ...draft, body: event.target.value })} aria-describedby={id + '-count'} />
            <p id={id + '-count'} className="text-end text-muted-foreground text-xs tabular-nums">{body.length} / {STUDIO_LIMITS[kind]}</p>
          </div>
          {kind === 'memory' && body.trim() && <div className="rounded-lg bg-muted p-3 text-sm wrap-anywhere">
            <p className="font-medium">{t('studio.summary')}</p><p>{compact(body)}</p>
          </div>}
          {retry ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              {t('studio.refreshFailed')}
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={retry}>{t('app.retry')}</Button>
            </div>
          ) : review ? (
            <div className="space-y-2 rounded-lg border p-3 text-sm wrap-anywhere">
              <p role="alert">{t(review.deleted ? 'studio.removed' : review.reload ? 'studio.conflict' : 'studio.libraryChanged')}</p>
              {review.reload?.item && <>
                <h3 className="font-semibold">{review.reload.title}</h3>
                <p className="text-muted-foreground text-xs">{byline(review.reload.item)}</p>
                <p className="max-h-40 overflow-y-auto whitespace-pre-wrap">{review.reload.body}</p>
              </>}
              <div className="flex flex-wrap gap-2">
                {review.reload && <Button className="h-auto whitespace-normal" type="button" size="sm" variant="outline" disabled={pending}
                  onClick={() => resolve(review.reload!)}>{t('studio.loadSaved')}</Button>}
                <Button type="button" size="sm" variant="outline" disabled={pending}
                  onClick={() => resolve(review.keep)}>{t(review.deleted ? 'studio.keepAsNew' : 'studio.keepDraft')}</Button>
              </div>
            </div>
          ) : stale && <Loading />}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={close}>{t('app.cancel')}</Button>
            <Button type="submit" disabled={!request || pending}>{t('app.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
