'use client';

import { useMutation } from '@tanstack/react-query';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useIsMobile } from '@tuturuuu/ui/hooks/use-mobile';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@tuturuuu/ui/sheet';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { isNotFoundError, revokeParentPortal } from './api';
import type {
  BlockedReport,
  ClassFamilies,
  ClassFamily,
  ClassItem,
} from './class-api';
import {
  byMonth,
  canSend,
  type Filters,
  type Group,
  groupOf,
  isTicked,
  itemKey,
  MARKS,
  type Marks,
  type Choice,
  sendable,
  shownItems,
  shownPending,
  sharedItems,
  statusOf,
  type Ticks,
  tickState,
} from './class-model';
import { formatMonth, formatShortDay } from './days';
import {
  useDailyPreviews,
  useInvoicePreviews,
  useReportPreviews,
} from './item-previews';
import { PreviewItem } from './preview-item';
import { toggleSelection } from './selection';

type PanelProps = {
  access: Omit<ClassFamilies, 'families'>;
  disabled: boolean;
  filters: Filters;
  group: Group;
  onFilters: (filters: Filters) => void;
  onTick: (picks: Choice[], on: boolean) => void;
  ticks: Ticks;
};

/**
 * What is behind one cell or one column title: a side panel, or a sheet from
 * the bottom on a phone. It shares the page's filters and ticks.
 */
export function ItemPanel({
  className,
  families,
  family,
  groups,
  onChanged,
  onClose,
  onGroup,
  onStep,
  onStopSharing,
  open,
  wsId,
  ...props
}: PanelProps & {
  className: string;
  /** Everyone the page shows, for a whole column. */
  families: ClassFamily[];
  /** One student with one parent; without it the panel is the whole class. */
  family: ClassFamily | undefined;
  groups: readonly Group[];
  onChanged: () => Promise<unknown>;
  onClose: () => void;
  onGroup: (group: Group) => void;
  /** Goes to the next or previous student, where there is one. */
  onStep: { previous?: () => void; next?: () => void };
  /** Only for staff who manage parents. */
  onStopSharing?: (family: ClassFamily) => void;
  open: boolean;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const phone = useIsMobile();
  const { filters, group, onFilters, ticks } = props;
  const countOf = (value: Group) =>
    family
      ? shownItems(family, filters, value).length +
        shownPending(family, filters, value).length
      : sharedItems(families, filters, value).length;
  const chosen = sendable(family ? [family] : families, filters).filter(
    (pick) => isTicked(pick.family, pick.item, ticks)
  ).length;
  return (
    <Sheet onOpenChange={(next) => !next && onClose()} open={open}>
      <SheetContent
        className={phone ? 'h-[80dvh] gap-0' : 'w-full gap-0 sm:max-w-lg'}
        side={phone ? 'bottom' : 'right'}
      >
        <SheetHeader className="pr-12">
          <SheetTitle>
            {family
              ? (family.childName ?? t('unnamed_child'))
              : t('by_class.whole_class')}
          </SheetTitle>
          <SheetDescription>
            {family
              ? t('guardian', {
                  name: family.parentName ?? t('unnamed_guardian'),
                })
              : className}
          </SheetDescription>
        </SheetHeader>
        <Tabs
          className="mx-4 min-h-0 flex-1"
          onValueChange={(value) => onGroup(value as Group)}
          value={group}
        >
          <TabsList className="h-auto w-full flex-wrap">
            {groups.map((value) => (
              <TabsTrigger className="flex-1" key={value} value={value}>
                {t('by_class.tab', {
                  count: countOf(value),
                  group: t(`by_class.group.${value}`),
                })}
              </TabsTrigger>
            ))}
          </TabsList>
          {group === 'mark' && (
            <ToggleGroup
              aria-label={t('by_class.marks.label')}
              onValueChange={(marks) =>
                marks && onFilters({ ...filters, marks: marks as Marks })
              }
              type="single"
              value={filters.marks}
              variant="segmented"
            >
              {MARKS.map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(`by_class.marks.${value}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          <TabsContent
            className="min-h-0 flex-1 overflow-y-auto pb-4"
            tabIndex={-1}
            value={group}
          >
            {family ? (
              <FamilyItems
                // A new student starts with everything closed.
                key={family.verificationId}
                {...props}
                family={family}
                onChanged={onChanged}
                wsId={wsId}
              />
            ) : (
              <SharedItems {...props} families={families} />
            )}
          </TabsContent>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2 border-t p-4">
          {family && (
            <>
              <Button
                disabled={!onStep.previous}
                onClick={onStep.previous}
                size="sm"
                variant="outline"
              >
                {t('previous_page')}
              </Button>
              <Button
                disabled={!onStep.next}
                onClick={onStep.next}
                size="sm"
                variant="outline"
              >
                {t('next_page')}
              </Button>
            </>
          )}
          <p aria-live="polite" className="text-muted-foreground text-sm">
            {t('by_class.chosen', { count: chosen })}
          </p>
          {family && onStopSharing && (
            <Button
              className="ml-auto"
              disabled={props.disabled}
              onClick={() => onStopSharing(family)}
              size="sm"
              variant="ghost"
            >
              {t('by_class.stop_sharing')}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

const useMonthTitle = () => {
  const t = useTranslations('parent-portal.by_class');
  const locale = useLocale();
  return (month: string) =>
    month
      ? t('month.of', { month: formatMonth(`${month}-01`, locale) })
      : t('month.none');
};

/** A daily report is known by its day; the class post may have no title. */
const useTitle = () => {
  const locale = useLocale();
  return ({ day, title }: { day: string | null; title: string | null }) =>
    [day && formatShortDay(day, locale), title].filter(Boolean).join(' · ') ||
    null;
};

function FamilyItems({
  access,
  disabled,
  family,
  filters,
  group,
  onChanged,
  onFilters,
  onTick,
  ticks,
  wsId,
}: PanelProps & {
  family: ClassFamily;
  onChanged: () => Promise<unknown>;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const monthTitle = useMonthTitle();
  const titleOf = useTitle();
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const verificationId = family.verificationId ?? '';
  const items = shownItems(family, filters, group);
  const pending = shownPending(family, filters, group);
  const open = items.filter((item) => opened.has(item.source_id));
  const reports = useReportPreviews(wsId, verificationId, open);
  const invoices = useInvoicePreviews(wsId, verificationId, open);
  const days = useDailyPreviews(wsId, verificationId, open);
  const withdraw = useMutation({
    mutationFn: (releaseId: string) =>
      revokeParentPortal(wsId, verificationId, releaseId),
    onSuccess: () => toast.success(t('withdrawn')),
    onError: (error) =>
      toast.error(
        t(isNotFoundError(error) ? 'item_not_found' : 'action_failed')
      ),
    onSettled: onChanged,
  });
  const labels = (item: ClassItem) => ({
    kind:
      group === 'mark'
        ? t(`by_class.marks.${item.homework ? 'homework' : 'exam'}`)
        : t(`kind.${item.kind}`),
    state: t(`by_class.status.${statusOf(item)}`),
  });
  const hidden =
    family.items.filter((item) => groupOf(item) === group).length -
    items.length;
  const rows = [
    ...items.map((item) => ({ month: item.month, day: item.day, item })),
    ...pending.map((report) => ({
      month: report.month,
      day: report.day,
      report,
    })),
  ].sort((a, b) => (b.day ?? '').localeCompare(a.day ?? ''));
  return (
    <div className="space-y-4">
      {rows.length === 0 && (
        <p className="text-muted-foreground text-sm">{t('by_class.nothing')}</p>
      )}
      {byMonth(rows).map(([month, inMonth]) => (
        <section className="space-y-2" key={month}>
          <h3 className="font-medium text-muted-foreground text-xs">
            {monthTitle(month)}
          </h3>
          <ul className="divide-y rounded-lg border">
            {inMonth.map((row) =>
              'report' in row ? (
                <Blocked
                  key={row.report.id}
                  reason={row.report.reason}
                  title={titleOf(row.report)}
                />
              ) : (
                <PreviewItem
                  busy={disabled || withdraw.isPending}
                  canComment={access.canComment}
                  childName={family.childName ?? t('unnamed_child')}
                  daily={days.get(row.item.source_id)}
                  invoice={invoices.get(row.item.source_id)}
                  item={{ ...row.item, title: titleOf(row.item) }}
                  key={itemKey(family, row.item)}
                  labels={labels(row.item)}
                  onChanged={onChanged}
                  onOpen={() =>
                    setOpened((current) =>
                      toggleSelection(current, row.item.source_id)
                    )
                  }
                  onSelect={() =>
                    onTick(
                      [{ family, item: row.item }],
                      !isTicked(family, row.item, ticks)
                    )
                  }
                  onWithdraw={(releaseId) => withdraw.mutate(releaseId)}
                  opened={opened.has(row.item.source_id)}
                  report={reports.get(row.item.source_id)}
                  selectable={canSend(family, row.item)}
                  selected={isTicked(family, row.item, ticks)}
                  verificationId={verificationId}
                  visibility={access}
                  wsId={wsId}
                />
              )
            )}
          </ul>
        </section>
      ))}
      {hidden > 0 && (
        <HiddenNote
          count={hidden}
          onShow={() =>
            onFilters({ ...filters, marks: 'all', month: '', status: '' })
          }
        />
      )}
    </div>
  );
}

/** A report that cannot be sent, and what has to happen first. */
function Blocked({
  reason,
  title,
}: {
  reason: BlockedReport['reason'];
  title: string | null;
}) {
  const t = useTranslations('parent-portal.by_class');
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 p-3 pl-10">
      <div className="min-w-0">
        <p className="wrap-anywhere font-medium">{title}</p>
        <p className="text-muted-foreground text-xs">
          {t(`blocked.${reason}.hint`)}
        </p>
      </div>
      <Badge variant="outline">{t(`blocked.${reason}.label`)}</Badge>
    </li>
  );
}

function HiddenNote({ count, onShow }: { count: number; onShow: () => void }) {
  const t = useTranslations('parent-portal.by_class');
  return (
    <p className="text-muted-foreground text-sm">
      {t('hidden', { count })}{' '}
      <Button className="-mx-2" onClick={onShow} size="compact" variant="link">
        {t('show_hidden')}
      </Button>
    </p>
  );
}

/** One tick for each test, report or month of invoices, for everyone shown. */
function SharedItems({
  disabled,
  families,
  filters,
  group,
  onTick,
  ticks,
}: PanelProps & { families: ClassFamily[] }) {
  const t = useTranslations('parent-portal');
  const monthTitle = useMonthTitle();
  const titleOf = useTitle();
  const rows = sharedItems(families, filters, group);
  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">{t('by_class.nothing')}</p>
    );
  }
  return (
    <div className="space-y-4">
      {byMonth(rows).map(([month, inMonth]) => (
        <section className="space-y-2" key={month}>
          <h3 className="font-medium text-muted-foreground text-xs">
            {monthTitle(month)}
          </h3>
          <ul className="divide-y rounded-lg border">
            {inMonth.map((row) => {
              const picks = row.picks.filter(({ family, item }) =>
                canSend(family, item)
              );
              const state = tickState(picks, ticks);
              const on = picks.filter(({ family, item }) =>
                isTicked(family, item, ticks)
              ).length;
              const sent = row.picks.filter(
                ({ item }) => item.release_state === 'published'
              ).length;
              const title = titleOf(row) ?? t(`by_class.group.${group}`);
              return (
                <li className="flex items-start gap-3 p-3" key={row.key}>
                  <Checkbox
                    aria-label={t('select_item', { item: title })}
                    checked={state}
                    className="mt-0.5"
                    disabled={disabled || picks.length === 0}
                    onCheckedChange={() => onTick(picks, state !== true)}
                  />
                  <div className="min-w-0">
                    <p className="wrap-anywhere font-medium">{title}</p>
                    <p className="text-muted-foreground text-xs">
                      {[
                        group === 'mark' &&
                          t(
                            `by_class.marks.${row.homework ? 'homework' : 'exam'}`
                          ),
                        picks.length > 0 &&
                          t('by_class.chosen_of', {
                            chosen: on,
                            total: picks.length,
                          }),
                        sent > 0 && t('by_class.sent_count', { count: sent }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
