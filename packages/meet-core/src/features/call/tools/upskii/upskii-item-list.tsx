'use client';

import { BookOpen, ClipboardCheck } from '@tuturuuu/icons';
import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import { Badge } from '@tuturuuu/ui/badge';
import { useFormatter, useTranslations } from 'next-intl';
import { useId } from 'react';
import { useUpskiiUpdated } from './upskii-class-card';
import { UpskiiContentList, UpskiiRowsSkeleton } from './upskii-content-list';
import { UpskiiCover } from './upskii-cover';
import {
  groupUpskiiItemsByModule,
  readUpskiiDetails,
  type UpskiiItemDetails,
} from './upskii-item-details';
import type { UpskiiListState } from './upskii-list-state';
import { useMeetingTimeZone } from '../../components/meeting-local-time';

const STATUS_VARIANT = {
  open: 'success',
  upcoming: 'secondary',
  closed: 'outline',
} as const;

function ItemBadge({ details }: { details: UpskiiItemDetails }) {
  const t = useTranslations('meet.call.upskii');
  if (details.status)
    return (
      <Badge variant={STATUS_VARIANT[details.status]} className="shrink-0">
        {t(`assessment_status.${details.status}`)}
      </Badge>
    );
  if (details.published === null) return null;
  return (
    <Badge
      variant={details.published ? 'success' : 'outline'}
      className="shrink-0"
    >
      {details.published ? t('published') : t('draft')}
    </Badge>
  );
}

function ItemRow({
  item,
  assessment,
  onSelect,
}: {
  item: UpskiiContentItem;
  assessment: boolean;
  onSelect: (item: UpskiiContentItem) => void;
}) {
  const t = useTranslations('meet.call.upskii');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  const details = readUpskiiDetails(item);
  const updated = useUpskiiUpdated(item.updatedAt);
  const titleId = useId();
  const metaId = useId();
  const facts = assessment
    ? [
        details.assessmentType
          ? t(`assessment_type.${details.assessmentType}`)
          : null,
        details.dueAt
          ? t('due', {
              date: format.dateTime(new Date(details.dueAt), {
                timeZone,
                dateStyle: 'medium',
              }),
            })
          : null,
      ].filter(Boolean)
    : [];
  const meta = facts.length ? facts.join(' · ') : updated;

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-labelledby={titleId}
      aria-describedby={meta ? metaId : undefined}
      className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <UpskiiCoverTile item={item} details={details} assessment={assessment} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={titleId} className="line-clamp-2 font-medium text-sm">
          {item.title}
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <ItemBadge details={details} />
          {meta && (
            <span
              id={metaId}
              className="min-w-0 truncate text-muted-foreground text-xs"
            >
              {meta}
            </span>
          )}
        </span>
      </span>
      <span className="hidden shrink-0 rounded-full bg-primary px-3 py-1.5 font-medium text-primary-foreground text-xs @2xs:inline">
        {assessment ? t('launch') : t('present')}
      </span>
    </button>
  );
}

function UpskiiCoverTile({
  item,
  details,
  assessment,
}: {
  item: UpskiiContentItem;
  details: UpskiiItemDetails;
  assessment: boolean;
}) {
  return (
    <UpskiiCover
      title={item.title}
      imageUrl={details.imageUrl}
      icon={assessment ? ClipboardCheck : BookOpen}
      className="aspect-4/3 w-14 rounded-lg"
    />
  );
}

/**
 * One class's lessons or assessments, grouped by chapter when Upskii names
 * chapters. Choosing a row presents it to the room.
 */
export function UpskiiItemList({
  state,
  kind,
  onRetry,
  onLoadMore,
  onSelect,
}: {
  state: UpskiiListState;
  kind: 'lessons' | 'assessments';
  onRetry: () => void;
  onLoadMore: () => void;
  onSelect: (item: UpskiiContentItem) => void;
}) {
  const t = useTranslations('meet.call.upskii');
  const assessment = kind === 'assessments';
  return (
    <UpskiiContentList
      state={state}
      emptyTitle={assessment ? t('empty_assessments') : t('empty_lessons')}
      skeleton={<UpskiiRowsSkeleton />}
      onRetry={onRetry}
      onLoadMore={onLoadMore}
    >
      {({ items }) => {
        const groups = groupUpskiiItemsByModule(items);
        const named = groups.some((group) => group.module);
        return (
          <div className="flex flex-col gap-4">
            {groups.map((group) => (
              <section
                key={group.module?.id ?? 'other'}
                aria-label={
                  named ? (group.module?.title ?? t('other_items')) : undefined
                }
                className="flex flex-col gap-1"
              >
                {named && (
                  <h4 className="px-2 font-medium text-muted-foreground text-xs">
                    {group.module?.title ?? t('other_items')}
                  </h4>
                )}
                <ul className="grid grid-cols-1 gap-1 @3xl:grid-cols-2">
                  {group.items.map((item) => (
                    <li key={item.id} className="min-w-0">
                      <ItemRow
                        item={item}
                        assessment={assessment}
                        onSelect={onSelect}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        );
      }}
    </UpskiiContentList>
  );
}
