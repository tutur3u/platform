import { cn } from '@tuturuuu/utils/format';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Cake, Repeat, SkipForward } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { REPEAT, repeatOf } from '../../../domain/repeat';
import { SetDate } from '../../components/record-guidance-row';
import { RepeatFold } from '../../components/repeat';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { collectionsQuery } from '../../queries';
import type { StoredRecord } from '../../types';

interface Item { id: string; collectionId: string; kind: 'event' | 'task' | 'birthday'; title: string; day: string; end: string }
/** An entry of the calendar. `at`: one day of a repeating event. `quiet`: a repeating task or a birthday, which opens its record. */
export type Entry = StoredRecord & { at?: string; quiet?: 'task' | 'birthday' };

export const repeatsQuery = (from: string, to: string) => ({
  // Under 'related', which every change to a record reads again.
  queryKey: ['related', 'repeats', from, to],
  queryFn: () => api<{ items: Item[] }>(`/api/repeats?from=${from}&to=${to}`),
});

/** Every day of a repeating event in place of its first one, with repeating tasks and birthdays beside them. */
export function withRepeats(events: StoredRecord[], items: Item[]): Entry[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  const days = items.flatMap(({ id, collectionId, kind, title, day, end }): Entry[] => {
    if (kind !== 'event') return [{ id, collectionId, quiet: kind, data: { title, start_date: day, end_date: end } } as unknown as Entry];
    const event = byId.get(id);
    return event ? [{ ...event, at: day, data: { ...event.data, start_date: day, end_date: end } }] : [];
  });
  return [...events.filter((event) => !repeatOf(event.data.repeat)), ...days];
}

export function QuietEntry({ entry, tight = false }: { entry: Entry; tight?: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const birthday = entry.quiet === 'birthday';
  const Icon = birthday ? Cake : Repeat;
  const title = birthday ? t('step.birthday', { title: String(entry.data.title) }) : String(entry.data.title);
  return (
    <button type="button" title={title} onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: entry.collectionId }, search: { record: entry.id } })}
      className={cn('flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left text-muted-foreground text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring', tight && 'min-h-6 gap-0.5 rounded-sm px-0.5 py-0.5 text-[0.6875rem]')}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{title}</span>
    </button>
  );
}

/** The repeat of an event in the editor. `one` changes only the day that was opened. */
export function RepeatField({ value, day, busy, one, onChange }: {
  value: string; day: string; busy: boolean; onChange: (value: string) => void;
  one?: { at: string; onSkip: () => void; onMove: (to: string) => void };
}) {
  const { t } = useI18n();
  const collections = useQuery(collectionsQuery);
  // Someone may have removed the field from their events.
  const fields = collections.data?.find((item) => item.id === 'default-events')?.fields;
  if (!fields?.some((field) => field.key === REPEAT.key)) return null;
  return (
    <div className="grid gap-2">
      {one && <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={busy} onClick={one.onSkip}><SkipForward aria-hidden="true" />{t('repeat.skip')}</Button>
        <SetDate value={one.at} label={t('repeat.move')} disabled={busy} onSave={(to) => { if (to !== one.at) one.onMove(to); }} />
        <p className="text-muted-foreground text-xs">{t('repeat.series')}</p>
      </div>}
      <RepeatFold value={value} day={day} onChange={onChange} />
    </div>
  );
}
