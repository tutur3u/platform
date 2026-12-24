import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useState } from 'react';
import type { Original } from '../chat-files/types';
import type { AgainDone, AgainState, AgainUndo } from '../read-again/types';
import { ApiError, api } from './api';
import { useI18n } from './i18n';
import { kept, putAllBack } from './lib/put-back';
import { mindStatusQuery, useMindChanged, useMindSettings } from './mind-api';

const STAY_MS = 20_000;
/** The most that one request takes back. */
const BACK = 1_000;
/** What was read in one go, and what takes it back. */
interface Reading { read: number; items: AgainUndo[] }
/** `left` counts every file that keeps its text, also the ones that failed or are only in iCloud. */
interface Sum { read: number; left: number; failed: number; cloud: number; undo: AgainUndo[] }

export const readAgainQuery = queryOptions({
  queryKey: ['mind', 'read-again'],
  queryFn: () => api<AgainState>('/api/read-again'),
  refetchInterval: ({ state }) => state.data?.looking ? 5_000 : false,
});

/** Reads files again in small steps: the ones named, or all that differ. `going` is how far it is. */
export function useReadAgain() {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const changed = useMindChanged();
  const settings = useMindSettings();
  const [going, setGoing] = useState<{ done: number; all: number }>();
  const n = (count: number) => count.toLocaleString(language);
  const undo = useMutation({
    mutationFn: async ({ items }: Reading) => {
      const parts = Array.from({ length: Math.ceil(items.length / BACK) }, (_, part) => ({ items: items.slice(part * BACK, (part + 1) * BACK) }));
      const done = await putAllBack<{ back: number; lost: number }>(t, '/api/read-again/undo', parts);
      return done.reduce((sum, { back, lost }) => ({ back: sum.back + back, lost: sum.lost + lost }), { back: 0, lost: 0 });
    },
    onSuccess: ({ back, lost }) => toast(t('again.back', { n: n(back) }), lost ? { description: t('again.lost', { n: n(lost) }) } : undefined),
    onError: (error, reading) => {
      // Nothing else takes a whole reading back, so after a no the person can still change their mind.
      if (kept(error)) offer(reading, errorMessage(error));
      else toast.error(errorMessage(error));
    },
    onSettled: changed,
  });
  /** Says how much was read, with Undo. */
  function offer(reading: Reading, more: string) {
    toast(t('again.done', { n: n(reading.read) }), {
      duration: STAY_MS, description: more || undefined, action: reading.items.length ? { label: t('app.undo'), onClick: () => undo.mutate(reading) } : undefined,
    });
  }
  const tell = ({ read, left, failed, cloud, undo: items }: Sum) => {
    if (!read && !left) return;
    offer({ read, items }, [left > failed + cloud && t('again.left', { n: n(left - failed - cloud) }), cloud && t('again.cloud', { n: n(cloud) }), failed && t('again.failed', { n: n(failed) })].filter(Boolean).join(' '));
  };
  const run = useMutation({
    mutationFn: async (ids?: string[]) => {
      // Lumen checks it as well. Asked here, the line does not say that it begins.
      if (client.getQueryData(mindStatusQuery.queryKey)?.settings.running === false) throw new ApiError('again_paused');
      const sum: Sum = { read: 0, left: 0, failed: 0, cloud: 0, undo: [] };
      const all = ids?.length ?? client.getQueryData(readAgainQuery.queryKey)?.differ.n ?? 0;
      setGoing({ done: 0, all });
      try {
        for (let more = 1; more > 0;) {
          const done = await api<AgainDone>('/api/read-again', { method: 'POST', body: ids ? { ids } : {} });
          sum.read += done.read;
          sum.left += done.left.length;
          sum.failed += done.left.filter(({ why }) => why === 'failed').length;
          sum.cloud += done.left.filter(({ why }) => why === 'cloud').length;
          sum.undo.push(...done.undo);
          setGoing({ done: Math.min(all, sum.read + sum.left), all });
          more = ids ? 0 : done.more;
        }
      } finally {
        // What was read before a failure can still be taken back.
        tell(sum);
        setGoing(undefined);
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'again_paused') toast(errorMessage(error), { id: error.code, duration: STAY_MS, action: { label: t('read.resumeAll'), onClick: () => settings.mutate({ running: true }) } });
      else toast.error(errorMessage(error));
    },
    onSettled: changed,
  });
  return { going, busy: run.isPending || undo.isPending, run: (ids?: string[]) => run.mutate(ids) };
}

const heard = new Set<(file: Original, final?: boolean) => void>();
/** A file was added that Lumen has already, with a text from an older version. */
export const tellOlder = (file: Original, final?: boolean) => { for (const listener of heard) listener(file, final); };

/** Offers to read such a file again. Its old text stays until the person says so. */
export function useOlderFile() {
  const { t } = useI18n();
  const { run } = useReadAgain();
  useEffect(() => {
    const offer = (file: Original, final?: boolean) => { toast(t('again.chat', { name: file.name }), { description: final ? t('again.finalOne') : undefined, id: `older-${file.id}`, duration: STAY_MS, action: { label: t('again.do'), onClick: () => run([file.id]) } }); };
    heard.add(offer);
    return () => { heard.delete(offer); };
  }, [t, run]);
}
