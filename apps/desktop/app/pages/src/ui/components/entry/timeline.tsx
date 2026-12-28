import { ChevronRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useId, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { dateLocale } from '../../lib/dates';
import { ALL, type Group, groupMoments, openAtFirst } from '../../lib/entry/groups';
import type { Moment } from '../../lib/entry/moments';
import type { Grouping } from '../../lib/entry/views';
import type { When } from '../../lib/entry/when';
import { DateText } from '../date-text';
import { Markdown } from '../markdown';

const FIRST = 10;
const MORE = 30;

function useGroupName() {
  const { t, language } = useI18n();
  return (key: string) => !key ? t('entry.noDate') : key.length === 4 ? key
    : new Intl.DateTimeFormat(dateLocale(language), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1));
}

/** Dated lines on a line of time. Months or years fold, so a long history stays short. */
export function EntryTimeline({ items, group, oldest, name, shown }: {
  items: Moment[]; group?: Grouping; oldest?: boolean; name: string;
  /** All groups open or all folded, chosen beside the timeline. */
  shown?: { open: boolean };
}) {
  const groups = useMemo(() => groupMoments(items, group, oldest), [items, group, oldest]);
  // Folding starts again when the groups or their order change.
  return <Groups key={`${group}.${oldest}.${items.length}`} groups={groups} name={name} shown={shown} />;
}

function Groups({ groups, name, shown }: { groups: Group[]; name: string; shown?: { open: boolean } }) {
  const [open, setOpen] = useState(() => openAtFirst(groups));
  const [asked, setAsked] = useState(shown);
  if (asked !== shown) {
    setAsked(shown);
    if (shown) setOpen(new Set(shown.open ? groups.map((item) => item.key) : []));
  }
  const most = Math.max(...groups.map((item) => item.items.length));
  const change = (key: string) => setOpen((before) => {
    const next = new Set(before);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  return (
    <div role="group" aria-label={name} className="space-y-1">
      {groups.map((item) => <MomentGroup key={item.key} group={item} open={open.has(item.key)} share={groups.length > 2 ? item.items.length / most : undefined} onToggle={() => change(item.key)} />)}
    </div>
  );
}

function MomentGroup({ group, open, share, onToggle }: { group: Group; open: boolean; share?: number; onToggle: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const groupName = useGroupName();
  const [limit, setLimit] = useState(FIRST);
  const left = group.items.length - limit;
  if (group.key === ALL) return <ol className="m-0 list-none p-0 pl-0.5">{group.items.map((item, at) => <MomentRow key={at} item={item} alone />)}</ol>;
  return (
    <section>
      <h4 className="m-0">
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}
          className="-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 text-left font-medium text-sm hover:bg-accent">
          <ChevronRight aria-hidden="true" className={`size-3.5 shrink-0 text-muted-foreground ${open ? 'rotate-90' : ''}`} />
          <span className="min-w-0">{groupName(group.key)}</span>
          <span className="text-muted-foreground text-xs tabular-nums">{group.items.length}</span>
          {share !== undefined && (
            <svg aria-hidden="true" width="64" height="4" className="ml-auto shrink-0">
              <rect width={Math.max(3, 64 * share)} height="4" rx="2" fill="var(--entry-1)" opacity="0.55" />
            </svg>
          )}
        </button>
      </h4>
      {open && (
        <div id={id} className="pt-0.5 pb-1.5 pl-0.5">
          <ol className="m-0 list-none p-0">
            {group.items.slice(0, limit).map((item, at) => <MomentRow key={at} item={item} />)}
          </ol>
          {left > 0 && <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setLimit(limit + MORE)}>{t('entry.more', { n: Math.min(left, MORE) })}</Button>}
        </div>
      )}
    </section>
  );
}

function MomentRow({ item: { when, text }, alone }: { item: Moment; alone?: boolean }) {
  const { t } = useI18n();
  const ahead = when && when.start > new Date().toLocaleDateString('sv-SE');
  return (
    <li className="entry-moment text-sm" data-ahead={ahead || undefined} data-undated={!when || undefined}>
      {(when || alone) && <p className="text-muted-foreground text-xs leading-5">{when ? <WhenText when={when} /> : t('entry.noDate')}</p>}
      {text && <div className="min-w-0 [overflow-wrap:anywhere] [grid-column:-2]"><Markdown text={text} record /></div>}
    </li>
  );
}

function WhenText({ when }: { when: When }) {
  const groupName = useGroupName();
  if (when.exact !== 'day') return groupName(when.start.slice(0, when.exact === 'year' ? 4 : 7));
  if (!when.end) return <DateText value={when.start} />;
  return <><DateText value={when.start} relative={false} /> – <DateText value={when.end} relative={false} /></>;
}
