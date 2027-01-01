import { ChevronDown, ChevronRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useMemo, useState } from 'react';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import type { List, TaskRow } from './calls';
import { type Card, GROUPS, type Group, triage } from './fleet';
import { FleetActivity } from './fleet-activity';
import { FleetDetail } from './fleet-detail';
import { dueText } from './words';

const PAGE = 40;
type Props = {
  tasks: readonly TaskRow[];
  lists: readonly List[];
  place: string;
  at: number;
  stale: boolean;
  onOpen(id: string): void;
};

/** Working set of this personal workspace. Never ask for tasks on this Mac. */
export function FleetBoard({ place, tasks, lists, at, stale, onOpen }: Props) {
  const { t, language } = useI18n();
  const [activity, setActivity] = useState(false);
  const [board, setBoard] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Group | 'all'>('all');
  const [selected, select] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const boards = useMemo(() => new Map(lists.flatMap(({ board }) =>
    board ? [[board.id, board.name] as const] : [])), [lists]);
  const picked = boards.has(board) ? board : '';
  const { cards, groups, unknown } = useMemo(
    () => triage(tasks, lists, picked, search), [tasks, lists, picked, search]
  );
  const visible = filter === 'all' ? cards : (groups.get(filter) ?? []);
  function reset() {
    select('');
    setLimit(PAGE);
  }
  const nav = (
    <div role="group" aria-label={t('ownTasks.fleet')} className="flex gap-1">
      <Button
        size="sm" aria-pressed={!activity} variant={activity ? 'ghost' : 'secondary'}
        onClick={() => setActivity(false)}
      >
        {t('ownTasks.title')}
      </Button>
      <Button
        size="sm" aria-pressed={activity} variant={activity ? 'secondary' : 'ghost'}
        disabled={stale && !activity}
        onClick={() => { select(''); setActivity(true); }}
      >
        {t('fleet.activity.title')}
      </Button>
    </div>
  );
  if (activity) return (
    <div className="space-y-4">
      {nav}
      <FleetActivity place={place} stale={stale} />
    </div>
  );
  const now = new Date();
  return (
    <div className="space-y-4">
      {nav}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-44 flex-1">
          <Input
            type="search" value={search}
            placeholder={t('fleet.search')} aria-label={t('fleet.search')}
            onChange={(event) => { reset(); setSearch(event.target.value); }}
          />
        </div>
        {boards.size > 1 && (
          <Select value={picked || 'all'} onValueChange={(value) => {
            reset();
            setFilter('all');
            setBoard(value === 'all' ? '' : value);
          }}>
            <SelectTrigger className="max-w-full sm:max-w-56" aria-label={t('fleet.board')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('fleet.allBoards')}</SelectItem>
              {[...boards].map(([id, name]) =>
                <SelectItem key={id} value={id}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>
      <div role="group" aria-label={t('fleet.filter')} className="flex flex-wrap gap-1">
        {(['all', ...GROUPS] as const).map((group) => {
          const count = group === 'all' ? cards.length : groups.get(group)?.length ?? 0;
          if (!count && group !== filter && group !== 'all') return null;
          return (
            <Button
              key={group} size="sm" aria-pressed={group === filter}
              variant={group === filter ? 'secondary' : 'ghost'}
              onClick={() => { reset(); setFilter(group); }}
            >
              {t(`fleet.${group}`)}
              <span className="text-muted-foreground tabular-nums">{count}</span>
            </Button>
          );
        })}
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-muted-foreground text-xs">
        <span>{t('fleet.relationships')}</span>
        {unknown > 0 && <span>{t('fleet.incomplete', { n: unknown })}</span>}
        {at > 0 && !stale && (
          <span className="ml-auto">{t('fleet.read', {
            when: new Date(at).toLocaleString(language),
          })}</span>
        )}
      </div>
      {visible.length === 0 ? (
        <p role="status" className="rounded-md border border-dashed p-6 text-center text-sm">
          {t('fleet.noMatch')}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {visible.slice(0, limit).map((card) => {
            const { task, fleet, list } = card;
            const id = `${fleet.board}/${list.id}/${task.id}`;
            const expanded = selected === id;
            const Arrow = expanded ? ChevronDown : ChevronRight;
            return (
              <li key={id}>
                <button
                  type="button" aria-expanded={expanded && !stale} data-task={task.id}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-md px-3 py-3 text-left text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring',
                    expanded && 'bg-muted/50'
                  )}
                  aria-disabled={stale && !expanded}
                  onClick={() => {
                    if (expanded || !stale) select(expanded ? '' : id);
                  }}
                >
                  <Arrow aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      {fleet.code && <span className="font-mono text-muted-foreground">{fleet.code}</span>}
                      <Status card={card} />
                      {task.priority && <span className="ml-auto text-muted-foreground">
                        {t(`ownTasks.priority.${task.priority}`)}
                      </span>}
                    </span>
                    <span className="block font-medium wrap-anywhere">{task.name}</span>
                    <span className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground text-xs wrap-anywhere">
                      {list.board && !picked && <span>{list.board.name}</span>}
                      <span>{list.name}</span>
                      {fleet.owner && <span>{fleet.owner}</span>}
                      {task.end !== null && <span className="ml-auto">
                        {dueText(task, { language, t }, now)}
                      </span>}
                    </span>
                  </span>
                </button>
                {expanded && !stale && (
                  <FleetDetail card={card} place={place} onOpen={onOpen} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {visible.length > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + PAGE)}>
          {t('fleet.more', { n: visible.length - limit })}
        </Button>
      )}
    </div>
  );
}

function Status({ card: { group, fleet } }: { card: Card }) {
  const { t } = useI18n();
  return (
    <span className={cn(
      'font-medium',
      group === 'needs' && 'rounded bg-primary px-1.5 py-0.5 text-primary-foreground',
      group === 'blocked' && 'text-destructive',
    )}>
      {t(`fleet.${group}`)}
      {group === 'needs' && fleet.blocked && ` · ${t('fleet.blocked')}`}
    </span>
  );
}
