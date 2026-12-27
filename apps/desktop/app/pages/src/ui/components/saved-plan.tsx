import { useNavigate } from '@tanstack/react-router';
import { MessagesSquare, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { SavedPlan } from '../../plan-card/types';
import { ApiError } from '../api';
import { useUndoSaved } from '../chat-changes-api';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { addedIn, UndoKept } from './undo-kept';

/** How many datasets and records are named. The rest is a number. */
const NAMED = 3;

/** Said before a clean-up that takes the Undo of saved cards with several steps. */
export function UndoEnds({ count = 0 }: { count?: number }) {
  const { t } = useI18n();
  return count > 0 && <p role="note" className="flex gap-2 text-sm text-warning"><Undo2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{t(counted('planCard.cleanUp', count), { n: count })}</p>;
}

/** What a saved card with several steps changed, with its Undo. The chat it came from can be gone. */
export function SavedPlanRow({ plan }: { plan: SavedPlan }) {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const undo = useUndoSaved();
  const all = [...plan.datasets ?? [], ...plan.records.map(({ title }) => title || t('records.untitled'))];
  const names = all.slice(0, NAMED).join(', ') + (all.length > NAMED ? ` +${all.length - NAMED}` : '');
  const what = names ? t(counted('planCard.savedIn', plan.steps), { n: plan.steps, names }) : t(counted('planCard.saved', plan.steps), { n: plan.steps });
  const { error } = undo;
  const added = addedIn(error);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1 text-sm">
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere">{what}</span>
      {plan.threadId && <Button type="button" size="sm" variant="ghost" onClick={() => void navigate({ to: '/chat', search: { thread: plan.threadId! } })}><MessagesSquare aria-hidden="true" />{t('planCard.openChat')}</Button>}
      <Button type="button" size="sm" variant="outline" disabled={undo.isPending} aria-label={t('chatChange.undoLabel', { what })} onClick={() => undo.mutate({ id: plan.id })}><Undo2 aria-hidden="true" />{t('planCard.undo')}</Button>
      {added && <UndoKept entries={added} others={plan.steps > added.length} busy={undo.isPending} onKeep={(keep) => undo.mutate({ id: plan.id, keep })} />}
      {error && !added && <p role="alert" className="basis-full text-destructive">{error instanceof ApiError && error.code === 'plan_changed' && error.detail ? t('planCard.changedOne', { name: error.detail }) : errorMessage(error)}</p>}
    </div>
  );
}
