import { Check, Pencil, Sparkles, Undo2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useId } from 'react';
import type { Draft, FillField } from '../../profile/types';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { readNames } from '../lib/linked-names';
import type { ProfileFillActions } from '../routes/profile/fill-api';
import { ProfileSources } from './profile-source';
import { WikilinkTextarea } from './wikilink-textarea';

/** The small button beside a field's name. */
export function ProfileFillButton({ field, label, fill }: { field: FillField; label: string; fill: ProfileFillActions }) {
  const { t } = useI18n();
  return (
    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={!fill.state || fill.busy} aria-label={t('fill.one', { field: label })} title={t('fill.one', { field: label })} onClick={() => fill.fill([field])}>
      <Sparkles aria-hidden="true" />{t('fill.short')}
    </Button>
  );
}

/** A suggested text beside the current one, with what it rests on. The field changes only when it is used. */
export function ProfileDraft({ draft, label, filled, fill }: { draft: Draft; label: string;
  /** The field says something now, which this would replace. */
  filled: boolean; fill: ProfileFillActions }) {
  const { t } = useI18n();
  const id = useId();
  const { edited, text, add, item } = fill.answer(draft);
  const use = t(add ? 'fill.add' : filled ? 'fill.replace' : 'fill.use');
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2 rounded-lg border border-dashed bg-muted/40 p-3 text-sm">
      <h4 id={id} className="flex flex-wrap items-center gap-x-2 font-medium text-xs"><Sparkles aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">{t('fill.draft', { field: label })}.</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{draft.model ? t('fill.fromModel', { model: draft.model }) : t('fill.fromData')}</span></h4>
      {edited === undefined ? <p className="whitespace-pre-line [overflow-wrap:anywhere]">{readNames(draft.text).text}</p>
        : <WikilinkTextarea autoFocus names aria-label={t('fill.draft', { field: label })} placeholder={readNames(draft.text).text} className="field-sizing-content min-h-20 bg-background" value={edited} onValueChange={(next) => fill.edit(draft, next)} />}
      {add && <p className="text-muted-foreground text-xs">{t(draft.part ? 'fill.part' : 'fill.older')}</p>}
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" className="h-8" disabled={fill.saving || !text.trim()} aria-label={`${use}: ${label}`} onClick={() => fill.accept([item])}><Check aria-hidden="true" />{use}</Button>
        {edited === undefined && <Button type="button" size="sm" variant="outline" className="h-8" aria-label={`${t('fill.edit')}: ${label}`} onClick={() => fill.edit(draft, draft.text)}><Pencil aria-hidden="true" />{t('fill.edit')}</Button>}
        <Button type="button" size="sm" variant="ghost" className="h-8" disabled={fill.saving} aria-label={`${t('fill.skip')}: ${label}`} onClick={() => fill.skip([draft.field])}><X aria-hidden="true" />{t('fill.skip')}</Button>
      </div>
      <div><p className="text-muted-foreground text-xs">{t('fill.based')}</p><ProfileSources sources={draft.sources} disabled={fill.saving} onLeave={(key) => fill.leave(key, true)} /></div>
    </section>
  );
}

/** Says for a field that it was just saved, or could not be. Always there, so a screen reader hears it. */
export function SavedMark({ on, failed }: { on: boolean; failed: boolean }) {
  const { t } = useI18n();
  return <span role="status" className={cn('inline-flex items-center gap-1 text-xs', failed ? 'text-destructive' : 'text-muted-foreground')}>{failed ? t('profile2.notSaved') : on && <><Check aria-hidden="true" className="size-3.5" />{t('mind.saved')}</>}</span>;
}

/** Puts back what a field said before it was filled, until the person changes it. */
export function ProfileUndo({ field, label, fill }: { field: FillField; label: string; fill: ProfileFillActions }) {
  const { t } = useI18n();
  if (!fill.state?.undo.some((item) => item.field === field)) return null;
  return <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={fill.busy} title={t('fill.filled')} aria-label={`${t('app.undo')}: ${label}`} onClick={() => fill.undo(field)}><Undo2 aria-hidden="true" />{t('app.undo')}</Button>;
}

/** Why a field got no draft. */
export function ProfileFieldNote({ field, fill }: { field: FillField; fill: ProfileFillActions }) {
  const { t, errorMessage } = useI18n();
  const outcome = fill.state?.outcomes.find((item) => item.field === field);
  if (outcome) return (
    <p role={outcome.error ? 'alert' : 'status'} className={outcome.error ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}>
      {outcome.error ? errorMessage(new ApiError(outcome.error)) : t(outcome.reason === 'none' && field === 'preferences' && fill.kind === 'me' ? 'fill.reason.nonePreferences' : `fill.reason.${outcome.reason === 'failed' ? 'little' : outcome.reason}`)}
    </p>
  );
  return null;
}
