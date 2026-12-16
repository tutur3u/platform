'use client';

import type { TimelineLane } from '@tuturuuu/internal-api/infrastructure';
import { ChevronDown } from '@tuturuuu/icons';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@tuturuuu/ui/sheet';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatDuration, shortSha } from '../feed-filters';
import { Elapsed } from '../feed-timing';
import { AppStateChip } from './app-state-chip';
import { LaneDetail } from './lane-detail';
import { laneAttention } from './timeline-model';

function LaneSummary({ lane }: { lane: TimelineLane }) {
  const t = useTranslations('deployments.timeline');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const liveAt = lane.live?.status.liveAt ?? lane.live?.status.finishedAt;
  const attention = laneAttention(lane);
  const flight = lane.inFlight?.status;
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="w-28 shrink-0 truncate font-semibold text-sm">
        {lane.app}
      </span>
      <span className="min-w-0 text-muted-foreground text-xs">
        {lane.live ? (
          <>
            <span className="font-mono text-foreground">
              {shortSha(lane.live.sha)}
            </span>
            {liveAt != null && (
              <> · {format.relativeTime(new Date(liveAt), now)}</>
            )}
          </>
        ) : (
          t('lane.nothing_live')
        )}
      </span>
      {flight && (
        <AppStateChip state={flight.state}>
          {flight.triggeredAt !== null && (
            <span className="font-mono">
              <Elapsed from={flight.triggeredAt} />
            </span>
          )}
        </AppStateChip>
      )}
      {(attention === 'failed' || (flight && lane.failed)) && (
        <AppStateChip state="failed" />
      )}
      {attention === 'waiting' && <AppStateChip state="waiting" />}
      {lane.medianDayMs !== null && (
        <span className="ml-auto text-muted-foreground text-xs tabular-nums">
          {t('lane.median_short', {
            value: formatDuration(lane.medianDayMs) ?? '',
          })}
        </span>
      )}
    </span>
  );
}

/**
 * One production lane. Desktop: a disclosure whose summary is one compact
 * row. Phones: the row opens the same detail in a bottom sheet.
 */
export function DeployLaneRow({
  lane,
  open,
  mobile,
  onOpenChange,
}: {
  lane: TimelineLane;
  open: boolean;
  mobile: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('deployments.timeline');
  const [sheet, setSheet] = useState(false);
  const failed = laneAttention(lane) === 'failed';
  const rowClass = cn(
    'rounded-xl border bg-card',
    failed && 'border-destructive/30 bg-destructive/5'
  );
  if (mobile) {
    return (
      <li className={rowClass}>
        <button
          type="button"
          className="flex min-h-13 w-full items-center gap-2 px-3 py-2 text-left"
          aria-haspopup="dialog"
          onClick={() => setSheet(true)}
        >
          <LaneSummary lane={lane} />
        </button>
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
            <SheetHeader>
              <SheetTitle>
                {t('lane.sheet_title', { app: lane.app })}
              </SheetTitle>
            </SheetHeader>
            <div className="px-4 pb-6">
              <LaneDetail lane={lane} />
            </div>
          </SheetContent>
        </Sheet>
      </li>
    );
  }
  return (
    <li className={rowClass}>
      <details
        open={open}
        onToggle={(event) => {
          const next = event.currentTarget.open;
          if (next !== open) onOpenChange(next);
        }}
        className="group"
      >
        <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
          <LaneSummary lane={lane} />
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="border-t px-4 py-4">
          <LaneDetail lane={lane} />
        </div>
      </details>
    </li>
  );
}
