'use client';

import { ChevronLeft, ChevronRight } from '@tuturuuu/icons';
import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import { Button } from '@tuturuuu/ui/button';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { useIsMobile } from '@tuturuuu/ui/hooks/use-mobile';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { timetzToHour } from '@tuturuuu/utils/date-helper';
import { useTranslations } from 'next-intl';
import { memo, useMemo, useState } from 'react';
import { PaintLegend } from './availability-legend';
import DayPlanners from './day-planners';
import TimeColumn from './time-column';

/** Pages of at most this many dates keep each column wide enough to paint. */
export function datesPerPage(isMobile: boolean) {
  return isMobile ? 4 : 7;
}

function DatePlanner({
  timeblocks,
  dates,
  start,
  end,
  editable = false,
  disabled = false,
  showBestTimes = false,
  onBestTimesStatusByDateAction,
}: {
  timeblocks: Timeblock[];
  dates?: string[];
  start?: string;
  end?: string;
  editable?: boolean;
  disabled?: boolean;
  showBestTimes?: boolean;
  onBestTimesStatusByDateAction?: (status: Record<string, boolean>) => void;
}) {
  const t = useTranslations();
  const { user, setPreviewDate } = useTimeBlocking();
  const [tentativeMode, setTentativeMode] = useState(false);
  const [requestedPage, setRequestedPage] = useState(0);
  const isMobile = useIsMobile();

  const startHour = useMemo(() => timetzToHour(start), [start]);
  const endHour = useMemo(() => timetzToHour(end), [end]);

  const perPage = datesPerPage(isMobile);
  const totalPages = dates ? Math.ceil(dates.length / perPage) : 0;
  const page = Math.min(requestedPage, Math.max(totalPages - 1, 0));
  const currentDates = useMemo(
    () => dates?.slice(page * perPage, (page + 1) * perPage) ?? [],
    [dates, page, perPage]
  );

  if (!startHour || !endHour) {
    return <div className="h-64 animate-pulse rounded-lg bg-muted" />;
  }

  return (
    <div className="flex flex-col gap-4">
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={tentativeMode ? 'tentative' : 'available'}
            onValueChange={(value) => {
              if (value) setTentativeMode(value === 'tentative');
            }}
            aria-label={t(
              'meet-together-plan-details.availability_canvas_description'
            )}
          >
            <ToggleGroupItem value="available">
              {t('meet-together-plan-details.available')}
            </ToggleGroupItem>
            <ToggleGroupItem value="tentative">
              {t('meet-together-plan-details.tentative')}
            </ToggleGroupItem>
          </ToggleGroup>
          <PaintLegend />
        </div>
      )}

      {dates && (
        <div
          data-meet-grid-scroller
          className="flex w-full flex-col gap-4"
          onMouseLeave={
            editable
              ? undefined
              : (e) => {
                  e.preventDefault();
                  setPreviewDate(null);
                }
          }
        >
          <div className="max-h-[60vh] overflow-y-auto">
            <div className="flex gap-2">
              <TimeColumn
                id={editable ? 'self' : 'group'}
                start={startHour}
                end={endHour}
                className="flex-initial"
              />
              <DayPlanners
                timeblocks={timeblocks}
                dates={currentDates}
                start={startHour}
                end={endHour}
                editable={editable}
                disabled={editable ? (user ? disabled : true) : disabled}
                showBestTimes={showBestTimes}
                tentativeMode={tentativeMode}
                onBestTimesStatusByDateAction={onBestTimesStatusByDateAction}
                hideHeaders={false}
                stickyHeader={true}
              />
            </div>
          </div>

          {totalPages > 1 && (
            <nav className="flex items-center justify-center gap-3 text-muted-foreground text-sm tabular-nums">
              <Button
                variant="outline"
                size="icon"
                onClick={() => setRequestedPage(Math.max(0, page - 1))}
                disabled={page === 0}
                aria-label={t('common.previous')}
              >
                <ChevronLeft />
              </Button>
              <span aria-live="polite">
                {t('meet-together-plan-details.page_of', {
                  current: page + 1,
                  total: totalPages,
                })}
              </span>
              <Button
                variant="outline"
                size="icon"
                onClick={() =>
                  setRequestedPage(Math.min(totalPages - 1, page + 1))
                }
                disabled={page >= totalPages - 1}
                aria-label={t('common.next')}
              >
                <ChevronRight />
              </Button>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}

export default memo(DatePlanner);
