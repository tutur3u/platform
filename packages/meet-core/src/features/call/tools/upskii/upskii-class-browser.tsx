'use client';

import { GraduationCap, Lock } from '@tuturuuu/icons';
import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ComponentType, ReactNode } from 'react';
import { type UpskiiCardLayout, UpskiiClassCard } from './upskii-class-card';
import { UpskiiCardsSkeleton, UpskiiContentList } from './upskii-content-list';
import { groupUpskiiClasses } from './upskii-item-details';
import type { UpskiiListState } from './upskii-list-state';

function ClassSection({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
          <Icon className="size-3.5" />
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * The presenter's Upskii classes as cards or rows, with the account's
 * private space in its own section after them.
 */
export function UpskiiClassBrowser({
  state,
  layout,
  layoutControl,
  onRetry,
  onLoadMore,
  onSelect,
}: {
  state: UpskiiListState;
  layout: UpskiiCardLayout;
  /** Switches between cards and rows, beside the Classes heading. */
  layoutControl?: ReactNode;
  onRetry: () => void;
  onLoadMore: () => void;
  onSelect: (item: UpskiiContentItem) => void;
}) {
  const t = useTranslations('meet.call.upskii');
  return (
    <UpskiiContentList
      state={state}
      emptyTitle={t('empty_classes')}
      skeleton={<UpskiiCardsSkeleton list={layout === 'list'} />}
      onRetry={onRetry}
      onLoadMore={onLoadMore}
    >
      {({ items }) => {
        const { classes, personal } = groupUpskiiClasses(items);
        return (
          <div className="flex flex-col gap-5">
            {classes.length > 0 && (
              <ClassSection
                icon={GraduationCap}
                title={t('classes_section')}
                action={layoutControl}
              >
                <ul
                  className={cn(
                    'grid gap-3',
                    layout === 'list'
                      ? 'grid-cols-1 gap-1 @3xl:grid-cols-2'
                      : 'grid-cols-1 @2xs:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4'
                  )}
                >
                  {classes.map((item) => (
                    <li key={item.id} className="min-w-0">
                      <UpskiiClassCard
                        item={item}
                        layout={layout}
                        onSelect={onSelect}
                      />
                    </li>
                  ))}
                </ul>
              </ClassSection>
            )}
            {personal.length > 0 && (
              <ClassSection icon={Lock} title={t('personal_section')}>
                <ul className="grid grid-cols-1 gap-2 @3xl:grid-cols-2">
                  {personal.map((item) => (
                    <li key={item.id} className="min-w-0">
                      <UpskiiClassCard
                        item={item}
                        layout="list"
                        personal
                        onSelect={onSelect}
                      />
                    </li>
                  ))}
                </ul>
              </ClassSection>
            )}
          </div>
        );
      }}
    </UpskiiContentList>
  );
}
