'use client';

import { MessageSquare } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useId,
} from 'react';
import { useLiveActivities } from '../hooks/use-live-activities';
import { viewOfActivity } from '../stage-layout/activity-ids';
import type { ActivityPlacementControl } from '../stage-layout/use-activity-placement-preference';
import { activityTone } from '../stage-layout/activity-tones';
import { ActivityPlacementSetting } from './activity-placement-setting';
import {
  ActivityLaunchControl,
  type ActivityNavigation,
} from './activity-launch-control';
import { LiveActivitiesSection } from './live-activities-section';
import { LiveActivityLaunch } from './live-activity-launch';

export type { ActivityPlacementControl };

/** How the Activities picker presents its room navigation actions. */
export const ActivitiesNavigationContext = createContext<{
  legacyAllowed?: boolean;
  navigation?: ActivityNavigation;
}>({});

/** One entry in the Activities dialog. */
export type ActivityTile = {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Open for this person now; listed under Open now. */
  active: boolean;
  description?: string;
  stageId?: string;
  /** Launches the activity; absent where it may only be previewed. */
  open?: () => void;
  /** Content shown inside the dialog instead of launching anything. */
  page?: (close: () => void) => ReactNode;
  /** Whether the overview grid lists it; its sidebar entry always shows. */
  listed?: boolean;
  /** Offered only as Start for everyone, through a start grant. */
  startOnly?: boolean;
  /** Why this person cannot open it; shown in place of a launch action. */
  unavailable?: string;
};

function OpenBadge() {
  const t = useTranslations('meet.call.activities');
  return (
    <Badge variant="success">
      <span
        aria-hidden="true"
        className="mr-0.5 size-1.5 rounded-full bg-current motion-safe:animate-pulse"
      />
      {t('open_state')}
    </Badge>
  );
}

function LaunchButton({
  tile,
  onLaunch,
}: {
  tile: ActivityTile;
  onLaunch: (
    tile: ActivityTile,
    afterClose?: () => void,
    options?: { broadcast?: boolean }
  ) => void;
}) {
  const t = useTranslations('meet.call.activities');
  const { legacyAllowed, navigation } = useContext(ActivitiesNavigationContext);
  const live = useLiveActivities();
  if (tile.unavailable)
    return (
      <p className="text-muted-foreground text-sm">{tile.unavailable}</p>
    );
  if (!tile.open && !tile.page && !tile.startOnly) return null;
  if (live && tile.stageId && !tile.page)
    return (
      <LiveActivityLaunch
        live={live}
        activityId={tile.stageId}
        label={tile.label}
        active={tile.active}
        startOnly={tile.startOnly}
        onOpen={() => onLaunch(tile)}
      />
    );
  if (navigation && tile.stageId && !tile.page)
    return (
      <ActivityLaunchControl
        label={tile.label}
        onOpen={(afterClose) => onLaunch(tile, afterClose)}
        onBringEveryone={
          navigation.revealForRoom
            ? () => onLaunch(tile, undefined, { broadcast: true })
            : undefined
        }
        view={viewOfActivity(tile.stageId)}
        navigation={navigation}
        active={tile.active}
      />
    );
  const opens = tile.active || !!tile.page;
  const button = (
    <Button
      type="button"
      size="sm"
      variant={tile.active ? 'default' : 'outline'}
      className="rounded-full"
      aria-label={t(opens ? 'open_named' : 'start_named', {
        name: tile.label,
      })}
      onClick={() => onLaunch(tile)}
    >
      {t(opens ? 'open' : 'start')}
    </Button>
  );
  // Starting an activity opens it for this person only; Summon brings
  // others to it.
  if (tile.page || !legacyAllowed) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{t('hint')}</TooltipContent>
    </Tooltip>
  );
}

function ActivityIcon({ tile }: { tile: ActivityTile }) {
  const Icon = tile.icon;
  return (
    <span
      className={cn(
        'grid size-10 shrink-0 place-items-center rounded-lg',
        tile.active && tile.stageId ? activityTone(tile.stageId) : 'bg-muted'
      )}
    >
      <Icon className="size-5" />
    </span>
  );
}

function ActivityCard({
  tile,
  onLaunch,
}: {
  tile: ActivityTile;
  onLaunch: (
    tile: ActivityTile,
    afterClose?: () => void,
    options?: { broadcast?: boolean }
  ) => void;
}) {
  return (
    <li
      className={cn(
        'flex flex-col gap-4 rounded-xl border p-4',
        tile.active
          ? 'border-success/40 bg-success/10 shadow-elevation-1'
          : 'bg-card'
      )}
    >
      <div className="flex items-start gap-3">
        <ActivityIcon tile={tile} />
        <div className="grid min-w-0 flex-1 gap-1 pt-0.5">
          <p className="font-medium text-sm leading-5">{tile.label}</p>
          {tile.description && (
            <p className="text-muted-foreground text-sm">{tile.description}</p>
          )}
        </div>
        {tile.active && <OpenBadge />}
      </div>
      <div className="mt-auto flex items-center justify-end border-t pt-3">
        <LaunchButton tile={tile} onLaunch={onLaunch} />
      </div>
    </li>
  );
}

function ActivitySection({
  title,
  tiles,
  live = false,
  onLaunch,
}: {
  title: string;
  tiles: readonly ActivityTile[];
  /** Marks the section as what is running now, with a live dot and count. */
  live?: boolean;
  onLaunch: (
    tile: ActivityTile,
    afterClose?: () => void,
    options?: { broadcast?: boolean }
  ) => void;
}) {
  const id = useId();
  if (!tiles.length) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h3
        id={id}
        className="flex items-center gap-2 font-semibold text-base tracking-tight"
      >
        {live && (
          <span
            aria-hidden="true"
            className="size-2 rounded-full bg-success motion-safe:animate-pulse"
          />
        )}
        {title}
        {live && (
          <Badge aria-hidden="true" variant="secondary">
            {tiles.length}
          </Badge>
        )}
      </h3>
      <ul className="grid gap-3 sm:grid-cols-2">
        {tiles.map((tile) => (
          <ActivityCard key={tile.id} tile={tile} onLaunch={onLaunch} />
        ))}
      </ul>
    </section>
  );
}

/** The overview: what is open now, then everything that can be started. */
export function AllActivitiesPage({
  tiles,
  onLaunch,
  onFeedback,
  placementPreference,
  heldReason,
}: {
  tiles: readonly ActivityTile[];
  onLaunch: (
    tile: ActivityTile,
    afterClose?: () => void,
    options?: { broadcast?: boolean }
  ) => void;
  /** Set in a showcase preview, where attendees share feedback instead. */
  onFeedback?: () => void;
  /** Session preference for opening an activity while others are open. */
  placementPreference?: ActivityPlacementControl;
  /** Why this person can start nothing, shown when nothing is startable. */
  heldReason?: string;
}) {
  const t = useTranslations('meet.call.activities');
  const roomT = useTranslations('meet.call.room_tools');
  const live = useLiveActivities();
  const liveIds = new Set(live?.live.map((entry) => entry.id));
  // A held tile keeps its reason here even while its activity is live.
  const startable = tiles.filter(
    (tile) =>
      !tile.active &&
      tile.listed !== false &&
      (!!tile.unavailable || !(tile.stageId && liveIds.has(tile.stageId)))
  );
  return (
    <div className="space-y-8">
      {placementPreference && (
        <ActivityPlacementSetting control={placementPreference} variant="bar" />
      )}
      {onFeedback && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
          <Badge variant="outline">{roomT('preview')}</Badge>
          <p className="min-w-0 flex-1 text-muted-foreground text-sm">
            {roomT('preview_hint')}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={onFeedback}
          >
            <MessageSquare className="size-4" />
            {roomT('feedback')}
          </Button>
        </div>
      )}
      {live && (
        <LiveActivitiesSection
          live={live}
          tiles={tiles}
          onOpen={(tile) => onLaunch(tile)}
        />
      )}
      <ActivitySection
        live
        title={t('open_now')}
        tiles={tiles.filter(
          (tile) => tile.active && !(tile.stageId && liveIds.has(tile.stageId))
        )}
        onLaunch={onLaunch}
      />
      <ActivitySection
        title={t('start_section')}
        tiles={startable}
        onLaunch={onLaunch}
      />
      {heldReason && !startable.some((tile) => !tile.unavailable) && (
        <Empty compact announce title={heldReason} />
      )}
    </div>
  );
}

/** One activity's page: its name, description, state and launch action. */
export function ActivityDetailPage({
  tile,
  onLaunch,
}: {
  tile: ActivityTile;
  onLaunch: (
    tile: ActivityTile,
    afterClose?: () => void,
    options?: { broadcast?: boolean }
  ) => void;
}) {
  const roomT = useTranslations('meet.call.room_tools');
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
      <ActivityIcon tile={tile} />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="font-medium text-sm">{tile.label}</p>
        {tile.description && (
          <p className="text-muted-foreground text-sm">{tile.description}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {tile.active && <OpenBadge />}
        {!tile.open && !tile.page && !tile.unavailable && (
          <Badge variant="outline">{roomT('preview')}</Badge>
        )}
      </div>
      <LaunchButton tile={tile} onLaunch={onLaunch} />
    </div>
  );
}
