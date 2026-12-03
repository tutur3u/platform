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
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Separator } from '@tuturuuu/ui/separator';
import { Switch } from '@tuturuuu/ui/switch';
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
import { SegmentedToggle, SegmentedToggleItem } from './segmented-toggle';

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
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border px-3 py-2">
      <Label htmlFor={id} className="font-normal text-sm leading-5">
        {label}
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
    <div className="grid gap-4">
      <FollowSelfState nav={nav} />
      <FollowGroups
        groups={nav.groups.filter(
          (group) => group.leader.userId !== nav.selfUserId
        )}
      />
      <RoomNavigationTargets people={nav.others} selection={selection} />
      <Separator />
      <div className="grid gap-3">
        <Select value={destination} onValueChange={setDestination}>
          <SelectTrigger
            className="w-full"
            aria-label={t('summon.destination')}
          >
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
          <SegmentedToggle
            aria-label={t('summon.placement')}
            value={placement}
            onValueChange={(next) => {
              if (next === 'only' || next === 'alongside') setPlacement(next);
            }}
          >
            <SegmentedToggleItem value="only">
              <Maximize2 aria-hidden="true" className="size-4" />
              {t('summon.only')}
            </SegmentedToggleItem>
            <SegmentedToggleItem value="alongside">
              <LayoutPanelLeft aria-hidden="true" className="size-4" />
              {t('summon.alongside')}
            </SegmentedToggleItem>
          </SegmentedToggle>
        )}
        {nav.setAutoAccept && (
          <SwitchRow
            label={t('navigation.auto_accept')}
            checked={nav.autoAccept}
            onCheckedChange={nav.setAutoAccept}
          />
        )}
      </div>
      <DialogFooter>
        {!nav.leading && (
          <Button
            type="button"
            variant="outline"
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
      </DialogFooter>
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
    <div className="grid gap-4">
      <FollowSelfState nav={nav} />
      {!nav.canManage && (
        <SwitchRow
          label={t('follow.auto')}
          checked={nav.autoFollow}
          onCheckedChange={nav.setAutoFollow}
        />
      )}
      {nav.canManage && (
        <p className="text-muted-foreground text-sm">{t('navigation.alone')}</p>
      )}
      <FollowGroups groups={nav.groups} />
    </div>
  );
}
