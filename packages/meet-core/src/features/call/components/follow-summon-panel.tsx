'use client';
import {
  LayoutPanelLeft,
  Magnet,
  Maximize2,
  Navigation,
} from '@tuturuuu/icons';
import type {
  MeetNavigationPlacement,
  MeetRoomView,
} from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  type RoomNavigation,
  useSurfaceLabel,
} from '../hooks/use-room-navigation';
import { activityOfView, viewOfActivity } from '../stage-layout/activity-ids';
import { FollowGroups, FollowSelfState } from './follow-summon-status';
import {
  RoomNavigationTargets,
  useTargetSelection,
} from './room-navigation-targets';

/** Follow & Summon as the call shell provides it, with the stage's activities. */
export type FollowSummonNavigation = RoomNavigation & {
  openActivityIds?: readonly string[];
};

const CURRENT = 'current';

function SwitchRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 px-2.5">
      <Label htmlFor={id}>
        <span className="font-normal">{label}</span>
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/** Where a Summon takes people: the host's own view or one activity. */
function useDestinations(nav: FollowSummonNavigation, preset?: MeetRoomView) {
  const label = useSurfaceLabel();
  const ids = new Set(nav.openActivityIds ?? []);
  const presetId = preset ? activityOfView(preset) : null;
  if (presetId) ids.add(presetId);
  const options = [...ids].flatMap((id) => {
    const view = viewOfActivity(id);
    return view ? [{ id, view, label: label(view) }] : [];
  });
  return { options, initial: presetId ?? CURRENT };
}

/** What a host or co-host sees: who, then lead the room or summon once. */
function LeaderPanel({
  nav,
  preset,
  onDone,
}: {
  nav: FollowSummonNavigation;
  preset?: MeetRoomView;
  onDone: () => void;
}) {
  const t = useTranslations('meet.call');
  const selection = useTargetSelection(nav.others);
  const destinations = useDestinations(nav, preset);
  const [destination, setDestination] = useState(destinations.initial);
  const [placement, setPlacement] =
    useState<MeetNavigationPlacement>('alongside');
  const chosen = destinations.options.find((entry) => entry.id === destination);
  const busy = !selection.targets || nav.paused;
  const done = () => {
    selection.reset();
    onDone();
  };
  return (
    <div className="grid gap-3">
      <FollowSelfState nav={nav} />
      <RoomNavigationTargets people={nav.others} selection={selection} />
      <div className="grid gap-2 border-t pt-3">
        <Select value={destination} onValueChange={setDestination}>
          <SelectTrigger aria-label={t('summon.destination')}>
            <SelectValue placeholder={t('summon.destination_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CURRENT}>
              {t('summon.your_view', { surface: nav.surfaceName })}
            </SelectItem>
            {destinations.options.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {chosen && (
          <ToggleGroup
            aria-label={t('summon.placement')}
            className="w-full"
            size="sm"
            type="single"
            value={placement}
            variant="outline"
            onValueChange={(next) => {
              if (next === 'only' || next === 'alongside') setPlacement(next);
            }}
          >
            <ToggleGroupItem className="flex-1" value="only">
              <span className="inline-flex items-center gap-1.5">
                <Maximize2 aria-hidden="true" className="size-4" />
                {t('summon.only')}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem className="flex-1" value="alongside">
              <span className="inline-flex items-center gap-1.5">
                <LayoutPanelLeft aria-hidden="true" className="size-4" />
                {t('summon.alongside')}
              </span>
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {!nav.leading && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            shape="pill"
            disabled={busy}
            onClick={() => {
              if (selection.targets) nav.startLeading(selection.targets);
              done();
            }}
          >
            <Navigation aria-hidden="true" className="size-4" />
            {t('follow.start', { count: selection.count })}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          shape="pill"
          disabled={busy}
          onClick={() => {
            if (!selection.targets) return;
            if (chosen) nav.summon(selection.targets, chosen.view, placement);
            else nav.summon(selection.targets);
            done();
          }}
        >
          <Magnet aria-hidden="true" className="size-4" />
          {t('summon.submit', { count: selection.count })}
        </Button>
      </div>
      {nav.setAutoAccept && (
        <div className="border-t pt-1">
          <SwitchRow
            label={t('navigation.auto_accept')}
            checked={nav.autoAccept}
            onCheckedChange={nav.setAutoAccept}
          />
        </div>
      )}
      <FollowGroups
        groups={nav.groups.filter(
          (group) => group.leader.userId !== nav.selfUserId
        )}
      />
    </div>
  );
}

/**
 * The one Follow & Summon panel. Hosts and co-hosts pick people and either
 * lead the room (followers move with them) or summon them once, to their own
 * view or into an activity shown alone or alongside. Everyone else sees whom
 * they follow, can return to their own view or follow again, and chooses
 * whether presenters are followed automatically.
 */
export function FollowSummonPanel({
  nav,
  preset,
  onDone,
}: {
  nav: FollowSummonNavigation;
  preset?: MeetRoomView;
  onDone: () => void;
}) {
  const t = useTranslations('meet.call');
  if (nav.canManage && nav.others.length)
    return <LeaderPanel nav={nav} preset={preset} onDone={onDone} />;
  return (
    <div className="grid gap-3">
      <FollowSelfState nav={nav} />
      {!nav.canManage && (
        <SwitchRow
          label={t('follow.auto')}
          checked={nav.autoFollow}
          onCheckedChange={nav.setAutoFollow}
        />
      )}
      {nav.canManage && (
        <p className="px-2.5 text-muted-foreground text-sm">
          {t('navigation.alone')}
        </p>
      )}
      <FollowGroups groups={nav.groups} />
    </div>
  );
}
