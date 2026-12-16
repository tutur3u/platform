'use client';

import type { MeetLiveRoomActivity } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { LiveActivitiesApi } from '../hooks/use-live-activities';
import type { ActivityTile } from './activities-pages';
import { LiveActivityLaunch } from './live-activity-launch';

/**
 * The live entries with the tile that opens each, oldest first. A tile held
 * back from this person (`unavailable`) opens nothing, so it is not listed.
 */
export function liveActivityTiles(
  live: readonly MeetLiveRoomActivity[],
  tiles: readonly ActivityTile[]
) {
  return live.flatMap((entry) => {
    const tile = tiles.find(
      (candidate) => candidate.stageId === entry.id && !candidate.unavailable
    );
    return tile ? [{ entry, tile }] : [];
  });
}

export function LiveBadge() {
  const t = useTranslations('meet.call.activities');
  return (
    <Badge variant="success">
      <span
        aria-hidden="true"
        className="mr-0.5 size-1.5 rounded-full bg-current motion-safe:animate-pulse"
      />
      {t('live')}
    </Badge>
  );
}

/**
 * Live in this call: every activity started for everyone, whether or not
 * this person accepted its invite, until someone closes it for everyone.
 */
export function LiveActivitiesSection({
  live,
  tiles,
  onOpen,
}: {
  live: LiveActivitiesApi;
  tiles: readonly ActivityTile[];
  onOpen: (tile: ActivityTile) => void;
}) {
  const t = useTranslations('meet.call.activities');
  const id = useId();
  const rows = liveActivityTiles(live.live, tiles);
  if (!rows.length) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h3
        id={id}
        className="flex items-center gap-2 font-semibold text-base tracking-tight"
      >
        {t('live_section')}
        <Badge aria-hidden="true" variant="secondary">
          {rows.length}
        </Badge>
      </h3>
      <ul className="grid gap-3 sm:grid-cols-2">
        {rows.map(({ entry, tile }) => {
          const Icon = tile.icon;
          const here = live.hereCount(entry.id);
          const starter = live.nameOf(entry.startedBy);
          return (
            <li
              key={entry.id}
              className="flex flex-col gap-4 rounded-xl border border-success/40 bg-success/10 p-4 shadow-elevation-1"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
                  <Icon className="size-5" />
                </span>
                <div className="grid min-w-0 flex-1 gap-1 pt-0.5">
                  <p className="font-medium text-sm leading-5">{tile.label}</p>
                  <p className="text-muted-foreground text-sm">
                    {starter
                      ? t('started_by', { name: starter })
                      : t('here_count', here)}
                  </p>
                </div>
                <LiveBadge />
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
                {starter && (
                  <span className="text-muted-foreground text-sm">
                    {t('here_count', here)}
                  </span>
                )}
                <div className="ml-auto">
                  <LiveActivityLaunch
                    live={live}
                    activityId={entry.id}
                    label={tile.label}
                    active={tile.active}
                    onOpen={() => onOpen(tile)}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
