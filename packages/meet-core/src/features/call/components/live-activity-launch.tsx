'use client';

import { Lock, Users } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { LiveActivitiesApi } from '../hooks/use-live-activities';
import { isLiveActivityId } from '../lib/live-activities-state';
import { ActivityGrantPopover } from './activity-grant-popover';

/**
 * An activity card's actions in a room with live activities: Open for this
 * person, Start for everyone where they may start it for the room, and the
 * start grant for hosts and co-hosts. A live activity opens for anyone; one
 * that is not live opens only while the room allows opening activities just
 * for yourself.
 */
export function LiveActivityLaunch({
  live,
  activityId,
  label,
  active,
  startOnly = false,
  onOpen,
}: {
  live: LiveActivitiesApi;
  /** The stage id: `tool:<id>`, `board`, `document` or `programming`. */
  activityId: string;
  label: string;
  /** The activity is open for this person. */
  active: boolean;
  /** Reached only through a start grant: it cannot be opened just for this person. */
  startOnly?: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations('meet.call.activities');
  const [starting, setStarting] = useState(false);
  const entry = live.entryOf(activityId);
  // Classroom entries, such as Breakouts, are not room activities and have
  // no live entry, start or grant.
  const roomActivity = isLiveActivityId(activityId);
  const opens = !!entry || (!startOnly && (active || live.canOpenPersonal));
  const startable = roomActivity && !entry && live.canStart(activityId);
  const start = () => {
    setStarting(true);
    live
      .startLiveActivity(activityId)
      .then(() => onOpen())
      .catch(() => toast.error(t('start_failed', { name: label })))
      .finally(() => setStarting(false));
  };
  const openLabel = t('open_named', { name: label });
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {live.runs && roomActivity && (
        <ActivityGrantPopover
          label={label}
          grant={live.grantOf(activityId)}
          people={live.grantable()}
          unlisted={live.unlisted()}
          onChange={(grant) => live.setActivityStartGrant(activityId, grant)}
        />
      )}
      {startable && (
        <Button
          type="button"
          size="sm"
          variant={entry || active ? 'outline' : 'default'}
          shape="pill"
          className="pointer-coarse:h-11"
          disabled={starting}
          aria-label={t('start_for_everyone_named', { name: label })}
          onClick={start}
        >
          <Users aria-hidden="true" className="size-4" />
          {t('start_for_everyone')}
        </Button>
      )}
      {opens ? (
        <Button
          type="button"
          size="sm"
          variant={startable ? 'outline' : 'default'}
          shape="pill"
          className="pointer-coarse:h-11"
          aria-label={openLabel}
          onClick={onOpen}
        >
          {t(entry ? 'join' : 'open')}
        </Button>
      ) : startOnly ? null : (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* A disabled button gets no pointer events; the wrapper keeps the reason reachable. */}
            <span tabIndex={0} className="rounded-full">
              <Button
                type="button"
                size="sm"
                variant="outline"
                shape="pill"
                className="pointer-coarse:h-11"
                aria-label={openLabel}
                disabled
              >
                <Lock aria-hidden="true" className="size-4" />
                {t('open')}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{t('personal_off')}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
