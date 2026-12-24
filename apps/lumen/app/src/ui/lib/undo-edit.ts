import { useCallback, useEffect, useRef } from 'react';
import { toast } from '@tuturuuu/ui/sonner';
import type { RecordVersion } from '../../data/history-types';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { useInvalidate } from '../queries';
import type { RecordData, StoredRecord } from '../types';
import { putBack } from './put-back';
import { sameValue } from './record-values';

type Version = Pick<RecordVersion, 'id' | 'data' | 'deleted'>;

/** The version before this save, and the newest one. Nothing when the record was changed again since. */
export function beforeEdit(versions: readonly Version[], saved: RecordData): { id: number; expect: number } | undefined {
  const [latest] = versions;
  const text = JSON.stringify(saved);
  if (!latest || latest.deleted || JSON.stringify(latest.data) !== text) return;
  const previous = versions.find(({ data }) => JSON.stringify(data) !== text);
  return previous && !previous.deleted ? { id: previous.id, expect: latest.id } : undefined;
}

/** Says that an edit is saved, with Undo. It goes through the record's history, and refuses when something else changed since. */
export function useSaved() {
  const { t, errorMessage } = useI18n();
  const invalidate = useInvalidate();
  const now = useRef({ t, errorMessage, invalidate });
  useEffect(() => { now.current = { t, errorMessage, invalidate }; });
  /** `base` holds the values from before. The next save takes this message's place. */
  return useCallback((saved: StoredRecord, base: RecordData) => {
    const { t } = now.current;
    const undo = async () => {
      try {
        const { versions } = await api<{ versions: Version[] }>(`/api/records/${saved.id}/history`);
        const back = beforeEdit(versions, saved.data);
        if (!back) throw new ApiError('record_changed');
        await putBack(t, `/api/records/${saved.id}/history/restore`, back);
        toast.success(t('record.undone'), { id: 'record-saved', duration: 3_000 });
      } catch (error) {
        toast.error(now.current.errorMessage(error));
      } finally {
        await now.current.invalidate();
      }
    };
    const changed = Object.keys(base).some((key) => !sameValue(saved.data[key], base[key]));
    toast.success(t('records.saved'), { id: 'record-saved', duration: changed ? 6_000 : 1_500, action: changed ? { label: t('app.undo'), onClick: () => void undo() } : undefined });
  }, []);
}
