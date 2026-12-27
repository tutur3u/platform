import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useState } from 'react';
import { compact, type Kind, type Library, STUDIO_LIMITS } from '../../../studio/types';
import { ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { Loading } from '../loading';
import { useStudioWrite } from './api';
import { useAttribution } from './attribution-text';
import { draftWrite, reviewDraft, startDraft } from './draft';
import { Markdown } from '../markdown';

/** Adds or changes one memory or skill. A draft survives changes made elsewhere until the person decides. */
export function Editor({ kind, initial, library, retry, close }: {
  library: Library; kind: Kind; retry?: () => void; initial: ReturnType<typeof startDraft>; close: () => void;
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
            <Input id={id} placeholder={t(kind === 'memory' ? 'hint.memory' : 'hint.skill')} required value={title} disabled={pending} maxLength={STUDIO_LIMITS.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + '-body'}>{t(`studio.${kind}Body`)}</Label>
            <Textarea id={id + '-body'} placeholder={t(kind === 'memory' ? 'hint.memoryBody' : 'hint.skillBody')} value={body} required disabled={pending} maxLength={STUDIO_LIMITS[kind]} rows={6}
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
                <Markdown text={review.reload.body} />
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
