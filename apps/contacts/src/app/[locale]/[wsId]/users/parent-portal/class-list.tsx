'use client';

import { ChevronRight } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { type ClassFamilies, NO_CLASS, type PortalClass } from './class-api';
import {
  familyMatches,
  type Filters,
  GROUPS,
  type Group,
  linkOf,
  plain,
  sendable,
  shownItems,
  shownPending,
  type Ticks,
  waitingCount,
} from './class-model';

export type ClassRow = {
  info: PortalClass;
  state:
    | { status: 'loading' }
    | { status: 'error'; retry: () => void }
    | { status: 'ready'; data: ClassFamilies };
};

const familiesOf = ({ state }: ClassRow) =>
  state.status === 'ready' ? state.data.families : [];

/** The overview lists whole classes, so a search never sends part of one. */
export const classFilters = (filters: Filters): Filters => ({
  ...filters,
  search: '',
  status: '',
  link: '',
});

/** A class still loading stays listed, so rows never appear out of nowhere. */
export function shownClasses(rows: ClassRow[], filters: Filters, ticks: Ticks) {
  const inside = classFilters(filters);
  return rows.filter((row) => {
    if (
      !plain(row.info.name).includes(plain(filters.search.trim())) &&
      !familiesOf(row).some((family) => familyMatches(family, filters.search))
    ) {
      return false;
    }
    if (!filters.classes || row.state.status !== 'ready') return true;
    return filters.classes === 'waiting'
      ? waitingCount(sendable(familiesOf(row), inside), ticks) > 0
      : familiesOf(row).some(
          (family) =>
            linkOf(family) !== 'ready' ||
            shownPending(family, inside).length > 0
        );
  });
}

const GRID =
  'grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 md:grid-cols-[1rem_minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_2.25rem]';

export function ClassList({
  chosen,
  disabled,
  filters,
  groups,
  onChoose,
  onOpen,
  rows,
  ticks,
}: {
  chosen: ReadonlySet<string>;
  disabled: boolean;
  filters: Filters;
  /** The columns staff may see. */
  groups: readonly Group[];
  onChoose: (ids: string[], on: boolean) => void;
  onOpen: (id: string) => void;
  rows: ClassRow[];
  ticks: Ticks;
}) {
  const t = useTranslations('parent-portal.by_class');
  const on = rows.filter((row) => chosen.has(row.info.id)).length;
  return (
    <div className="rounded-lg border">
      <div className={`${GRID} text-muted-foreground text-xs`}>
        <Checkbox
          aria-label={t('choose_all_classes')}
          checked={
            on === 0 ? false : on === rows.length ? true : 'indeterminate'
          }
          disabled={disabled}
          onCheckedChange={() =>
            onChoose(
              rows.map((row) => row.info.id),
              on < rows.length
            )
          }
        />
        <span>{t('class')}</span>
        {GROUPS.map((group) => (
          <span className="hidden md:block" key={group}>
            {groups.includes(group) && t(`group.${group}`)}
          </span>
        ))}
        <span />
      </div>
      <ul className="divide-y border-t">
        {rows.map((row) => (
          <Row
            chosen={chosen.has(row.info.id)}
            disabled={disabled}
            filters={filters}
            groups={groups}
            key={row.info.id}
            onChoose={(value) => onChoose([row.info.id], value)}
            onOpen={() => onOpen(row.info.id)}
            row={row}
            ticks={ticks}
          />
        ))}
      </ul>
    </div>
  );
}

function Row({
  chosen,
  disabled,
  filters,
  groups,
  onChoose,
  onOpen,
  row,
  ticks,
}: {
  chosen: boolean;
  disabled: boolean;
  filters: Filters;
  groups: readonly Group[];
  onChoose: (on: boolean) => void;
  onOpen: () => void;
  row: ClassRow;
  ticks: Ticks;
}) {
  const t = useTranslations('parent-portal');
  const { info, state } = row;
  const outside = info.id === NO_CLASS;
  const name = outside ? t('by_class.no_class') : info.name;
  // Why a class turned up when the search is not in its name.
  const found =
    filters.search.trim() && !plain(name).includes(plain(filters.search.trim()))
      ? familiesOf(row).find((family) => familyMatches(family, filters.search))
      : undefined;
  return (
    <li className={GRID}>
      <Checkbox
        aria-label={t('by_class.choose_class', { name })}
        checked={chosen}
        disabled={disabled}
        onCheckedChange={() => onChoose(!chosen)}
      />
      <div className="min-w-0">
        <button
          className="wrap-anywhere rounded-sm text-left font-medium underline-offset-4 outline-ring hover:underline focus-visible:outline-2"
          onClick={onOpen}
          type="button"
        >
          {name}
        </button>
        <p className="text-muted-foreground text-xs">
          {found
            ? t('by_class.found', {
                name: found.childName ?? t('unnamed_child'),
              })
            : outside
              ? t('by_class.families', { count: info.students })
              : t('by_class.linked', {
                  linked: info.linked,
                  students: info.students,
                })}
        </p>
        {!info.published && (
          <p className="text-warning text-xs">{t('by_class.course_hidden')}</p>
        )}
      </div>
      {state.status === 'ready' ? (
        GROUPS.map((group) => (
          <div className="col-start-2 text-sm md:col-start-auto" key={group}>
            {groups.includes(group) && (
              <Cell
                families={state.data.families}
                filters={classFilters(filters)}
                group={group}
                ticks={ticks}
              />
            )}
          </div>
        ))
      ) : (
        <div className="col-start-2 text-sm md:col-span-3 md:col-start-auto">
          {state.status === 'loading' ? (
            <Skeleton className="h-4 w-32" />
          ) : (
            <span className="flex flex-wrap items-center gap-2" role="alert">
              <span className="text-destructive">
                {t('by_class.class_failed')}
              </span>
              <Button onClick={state.retry} size="sm" variant="outline">
                {t('records.retry')}
              </Button>
            </span>
          )}
        </div>
      )}
      <Button
        aria-label={t('by_class.open_class', { name })}
        className="col-start-3 row-start-1 md:col-start-auto md:row-start-auto"
        onClick={onOpen}
        size="icon"
        variant="ghost"
      >
        <ChevronRight />
      </Button>
    </li>
  );
}

function Cell({
  families,
  filters,
  group,
  ticks,
}: {
  families: ClassFamilies['families'];
  filters: Filters;
  group: Group;
  ticks: Ticks;
}) {
  const t = useTranslations('parent-portal.by_class');
  const waiting = waitingCount(sendable(families, filters, group), ticks);
  // One report waits once, however many parents the student has.
  const pending =
    group === 'report'
      ? new Set(
          families.flatMap((family) =>
            shownPending(family, filters).map((report) => report.id)
          )
        ).size
      : 0;
  const any = families.some(
    (family) => shownItems(family, filters, group).length > 0
  );
  return (
    <>
      <span className="text-muted-foreground md:hidden">
        {t(`group.${group}`)}:{' '}
      </span>
      <span className={waiting > 0 ? 'font-medium' : 'text-muted-foreground'}>
        {waiting > 0
          ? t('waiting_count', { count: waiting })
          : t(any ? 'all_sent' : 'nothing')}
      </span>
      {pending > 0 && (
        <span className="block text-muted-foreground text-xs">
          {t('pending_count', { count: pending })}
        </span>
      )}
    </>
  );
}
