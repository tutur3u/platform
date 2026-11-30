'use client';

import { ArrowLeft, LayoutGrid, List } from '@tuturuuu/icons';
import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import type { UpskiiPresentationItem } from '@tuturuuu/realtime/meet/room-upskii-presentation';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@tuturuuu/ui/breadcrumb';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { UpskiiCardLayout } from './upskii-class-card';
import { UpskiiClassBrowser } from './upskii-class-browser';
import { UpskiiItemList } from './upskii-item-list';
import { toPresentationItem } from './upskii-list-state';
import { useUpskiiContent } from './use-upskii-content';

type Tab = 'lessons' | 'assessments';

/** Where the presenter is in the picker; a class is chosen before its items. */
export type UpskiiPickerStep =
  | { kind: 'classes' }
  | { kind: 'class'; classId: string; classTitle: string; tab: Tab };

/**
 * The presenter chooses a class, then a lesson to present or an assessment to
 * launch. Lists load through the presenter's own session only.
 */
export function UpskiiPicker({
  busy,
  onPresent,
}: {
  busy: boolean;
  onPresent: (item: UpskiiPresentationItem) => void;
}) {
  const t = useTranslations('meet.call.upskii');
  const [step, setStep] = useState<UpskiiPickerStep>({ kind: 'classes' });
  const [layout, setLayout] = useState<UpskiiCardLayout>('grid');
  const classes = useUpskiiContent({ kind: 'classes', enabled: true });
  const inClass = step.kind === 'class' ? step : null;
  const items = useUpskiiContent({
    kind: inClass?.tab ?? 'lessons',
    classId: inClass?.classId ?? null,
    enabled: !!inClass,
  });
  const toClasses = () => setStep({ kind: 'classes' });

  const present = (item: UpskiiContentItem) => {
    if (busy || !inClass) return;
    const shared = toPresentationItem(item, inClass.classTitle);
    if (shared) onPresent(shared);
  };

  return (
    <div className="flex flex-col gap-3">
      {inClass && (
        <Breadcrumb aria-label={t('breadcrumb')}>
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem className="shrink-0">
              <button
                type="button"
                onClick={toClasses}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full pr-1 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              >
                <ArrowLeft className="size-4" />
                {t('back')}
              </button>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="min-w-0">
                <span className="block truncate font-medium">
                  {inClass.classTitle}
                </span>
              </BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      )}

      {inClass ? (
        <>
          <Tabs
            value={inClass.tab}
            onValueChange={(tab) =>
              setStep({
                ...inClass,
                tab: tab === 'assessments' ? tab : 'lessons',
              })
            }
          >
            <TabsList className="w-full">
              <TabsTrigger value="lessons" className="flex-1">
                {t('lessons')}
              </TabsTrigger>
              <TabsTrigger value="assessments" className="flex-1">
                {t('assessments')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <UpskiiItemList
            key={`${inClass.classId}:${inClass.tab}`}
            state={items.state}
            kind={inClass.tab}
            onRetry={items.retry}
            onLoadMore={items.loadMore}
            onSelect={present}
          />
        </>
      ) : (
        <UpskiiClassBrowser
          state={classes.state}
          layout={layout}
          layoutControl={
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={layout}
              aria-label={t('layout_label')}
              onValueChange={(value) => {
                if (value === 'grid' || value === 'list') setLayout(value);
              }}
            >
              <ToggleGroupItem value="grid" aria-label={t('layout_grid')}>
                <LayoutGrid className="size-4" />
              </ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label={t('layout_list')}>
                <List className="size-4" />
              </ToggleGroupItem>
            </ToggleGroup>
          }
          onRetry={classes.retry}
          onLoadMore={classes.loadMore}
          onSelect={(item) =>
            setStep({
              kind: 'class',
              classId: item.id,
              classTitle: item.title,
              tab: 'lessons',
            })
          }
        />
      )}
    </div>
  );
}
