import { useQuery } from '@tanstack/react-query';
import { type Text, textFor } from '../../../../../src/page/text';
import type { Source } from '../../../../../src/shared/places/contract';
import { useI18n } from '../../i18n';

const EVERY_MS = 5 * 60_000;
/** `lost`: the words for the calendars whose events are no longer synced. */
type Sync = { state: string; at: number | null; lost: string[] };

/** Null: the calendar itself says already why nothing can be read. */
export async function syncIn(source: Pick<Source, 'list'>): Promise<Sync | null> {
  const unsure = { state: 'unsure', at: null, lost: [] };
  try {
    const answer = await source.list('sync', {});
    if (answer.is === 'closed' && answer.why !== 'failed') return null;
    const fields = answer.is === 'here' ? answer.value.rows[0]?.fields : undefined;
    if (typeof fields?.state !== 'string') return unsure;
    return {
      state: fields.state,
      at: typeof fields.at === 'number' ? fields.at : null,
      lost: typeof fields.lost === 'string' ? fields.lost.split(',').filter(Boolean) : [],
    };
  } catch {
    return unsure;
  }
}

/** Undefined: there is nothing to say. An unknown word is never taken for "up to date". */
export function noticeOf(state: string, t: Text): string | undefined {
  switch (state) {
    case 'fine': return undefined;
    case 'gone': return t.syncGone;
    case 'off': return t.syncOff;
    case 'again': return t.syncAgain;
    case 'late': return t.syncLate;
    default: return t.syncUnsure;
  }
}

export function useSync(source: Source): Sync | null | undefined {
  const { data } = useQuery({
    queryKey: ['calendar-sync', source.place.word],
    queryFn: () => syncIn(source),
    refetchInterval: EVERY_MS,
    retry: false,
  });
  return data;
}

/** Says when events from Google were synced last, and when they may be out of date. */
export function SyncNotice({ sync, time }: {
  sync: Sync | null | undefined;
  time: Intl.DateTimeFormat;
}) {
  const { language } = useI18n();
  const t = textFor(language);
  if (!sync) return null;
  const said = [
    noticeOf(sync.state, t),
    sync.lost.length > 0 && t.syncOld,
    sync.at !== null && `${t.lastSync} ${time.format(sync.at)}`,
  ].filter(Boolean);
  if (said.length === 0) return null;
  return <p role="status" className="border-b px-4 py-2 text-sm">{said.join(' ')}</p>;
}
