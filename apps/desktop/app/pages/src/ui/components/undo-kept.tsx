import { useQuery } from '@tanstack/react-query';
import { Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { AddedSince, Keep, Named } from '../../chat-changes/added-since';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import './undo-kept.css';

/** What was added to new entries since they were saved, when that is why Undo did nothing. */
export function addedIn(error: unknown): AddedSince[] | null {
  if (!(error instanceof ApiError) || error.code !== 'chat_change_added' || !error.detail) return null;
  try {
    const entries: unknown = JSON.parse(error.detail);
    return Array.isArray(entries) && entries.length ? entries as AddedSince[] : null;
  } catch { return null; }
}

/** Where Undo stands in a notice, its answer does too. False when the error is about something else. */
export function sayKept(error: unknown, onKeep: (keep: Keep) => void) {
  const entries = addedIn(error);
  if (!entries) return false;
  toast.error(<UndoKept entries={entries} others={false} busy={false} onKeep={(keep) => { toast.dismiss(KEPT_NOTICE); onKeep(keep); }} />, { id: KEPT_NOTICE, duration: Number.POSITIVE_INFINITY });
  return true;
}
const KEPT_NOTICE = 'undo-kept';
/** It names entries and what was added, so it goes when something is deleted for good. */
export function forgetKept() { if (toast.getToasts().some(({ id }) => id === KEPT_NOTICE)) toast.dismiss(KEPT_NOTICE); }

/** Says what would be lost, and offers to keep these entries and take back the rest. `others`: whether the same Undo is about more than them. */
export function UndoKept({ entries, others, busy, onKeep }: { entries: AddedSince[]; others: boolean; busy: boolean; onKeep: (keep: Keep) => void }) {
  const { t, fieldLabel } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const fields = ({ collectionId }: AddedSince, keys: readonly string[]) => {
    const collection = collections?.find(({ id }) => id === collectionId);
    return keys.map((key) => { const field = collection?.fields.find((each) => each.key === key); return collection && field ? fieldLabel(collection, field) : key; }).join(', ');
  };
  const list = ({ names, more }: Named) => [...names, ...(more ? [t('undoKept.more', { n: more })] : [])].join(', ');
  const any = ({ names, more }: Named) => names.length + more > 0;
  const possible = others || entries.some(({ back }) => back.length > 0);
  return (
    <div className="undo-kept">
      <div role="alert" className="undo-kept">
        {entries.map((entry) => (
          <div key={entry.recordId} className="undo-kept">
            <p>{t('undoKept.since', { title: entry.title || t('records.untitled') })}</p>
            <ul>
              {any(entry.connected) && <li>{t('undoKept.connected', { names: list(entry.connected) })}</li>}
              {any(entry.mentioned) && <li>{t('undoKept.mentioned', { names: list(entry.mentioned) })}</li>}
              {any(entry.files) && <li>{t('undoKept.files', { names: list(entry.files) })}</li>}
              {any(entry.facts) && <li>{t('undoKept.facts', { names: list(entry.facts) })}</li>}
              {entry.changed.length > 0 && <li>{t('undoKept.changed', { names: fields(entry, entry.changed) })}</li>}
            </ul>
            {entry.back.length > 0 ? <p>{t('undoKept.back', { fields: fields(entry, entry.back) })}</p> : possible && <p>{t('undoKept.asItIs')}</p>}
          </div>
        ))}
        <p>{t(possible ? others ? 'undoKept.others' : 'undoKept.offer' : 'undoKept.none')}</p>
      </div>
      {possible && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onKeep(Object.fromEntries(entries.map(({ recordId, back }) => [recordId, back])))}><Undo2 aria-hidden="true" />{t(others ? 'undoKept.takeRest' : 'undoKept.take')}</Button>}
    </div>
  );
}
