import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { Toaster, toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect } from 'react';
import { ActivityLaunchControl } from '../../src/features/call/components/activity-launch-control';
import { ControlMenuScope } from '../../src/features/call/components/control-button';
import {
  type FollowSummonNavigation,
  FollowSummonPanel,
} from '../../src/features/call/components/follow-summon-panel';
import {
  FollowBanner,
  useRoomNavigationControls,
} from '../../src/features/call/components/room-navigation-controls';

// The real Follow & Summon panel, banner, More menu row, activity entry and
// attendee prompts over a fixed room state; only the room navigation hook and
// the realtime events behind the prompts are stood in for.
const noop = () => {};
const people = [
  { userId: 'u-lan', displayName: 'Lan Pham' },
  { userId: 'u-minh', displayName: 'Minh Tran' },
  { userId: 'u-an', displayName: 'An Nguyen' },
  { userId: 'u-khoi', displayName: 'Khoi Vo' },
];
const you = { userId: 'u-you', displayName: 'You' };

function navigation(
  patch: Partial<FollowSummonNavigation>
): FollowSummonNavigation {
  return {
    selfUserId: you.userId,
    view: { surface: 'tool', toolId: 'polls' },
    surfaceName: 'Polls',
    onStage: false,
    others: people,
    canManage: true,
    allowed: true,
    paused: false,
    leading: null,
    groups: [],
    followers: [],
    startLeading: noop,
    stopLeading: noop,
    summon: noop,
    closeForEveryone: async () => true,
    following: null,
    presenter: null,
    follow: noop,
    stopFollowing: noop,
    autoFollow: true,
    setAutoFollow: noop,
    autoAccept: true,
    setAutoAccept: noop,
    sameView: () => false,
    openActivityIds: ['tool:polls', 'document'],
    ...patch,
  } as FollowSummonNavigation;
}

const host = navigation({});
const presenting = navigation({
  leading: { targets: 'everyone', count: 4 },
  followers: people.slice(0, 3),
  groups: [{ leader: you, followers: people.slice(0, 3) }],
});
const attendee = navigation({
  selfUserId: 'u-minh',
  canManage: false,
  allowed: false,
  others: [you, ...people.filter((p) => p.userId !== 'u-minh')],
  following: { leaderId: you.userId, name: 'Thanh (host)' },
  groups: [
    {
      leader: { userId: you.userId, displayName: 'Thanh (host)' },
      followers: people.slice(0, 3),
    },
  ],
});
const brokeAway = navigation({
  ...attendee,
  following: null,
  presenter: { leaderId: you.userId, name: 'Thanh (host)' },
});
const preset: MeetRoomView = { surface: 'tool', toolId: 'polls' };

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    // The width of the Follow & Summon dialog's content (max-w-md less its
    // padding), inline because Tailwind does not scan fixtures.
    <section
      className="grid content-start gap-3 rounded-2xl border bg-background p-4 shadow-sm"
      style={{ width: '27rem' }}
    >
      <h2 className="font-semibold text-sm">{title}</h2>
      {children}
    </section>
  );
}

function MoreMenuRow({ nav }: { nav: FollowSummonNavigation }) {
  const controls = useRoomNavigationControls(nav);
  return (
    <ControlMenuScope onClose={noop}>
      {controls.menu}
      {controls.dialogs}
    </ControlMenuScope>
  );
}

/** The prompts an attendee gets when the room asks before moving them. */
function useAttendeePrompts() {
  const t = useTranslations('meet.call');
  useEffect(() => {
    const name = 'Thanh (host)';
    const prompt = { duration: Number.POSITIVE_INFINITY };
    const later = { label: t('navigation.not_now'), onClick: noop };
    toast(t('summon.invite', { name, surface: 'Polls' }), {
      ...prompt,
      id: 'fixture-summon',
      action: { label: t('summon.join'), onClick: noop },
      cancel: later,
    });
    toast(t('follow.ask', { name }), {
      ...prompt,
      id: 'fixture-follow',
      action: { label: t('follow.accept'), onClick: noop },
      cancel: later,
    });
  }, [t]);
}

export function FollowSummonScene() {
  useAttendeePrompts();
  return (
    <div className="flex min-h-screen flex-col gap-4 bg-muted/30 p-6 text-foreground">
      <Toaster expand />
      <div className="overflow-hidden rounded-xl border">
        <FollowBanner nav={presenting} />
        <FollowBanner nav={attendee} />
        <FollowBanner nav={brokeAway} />
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <Card title="Host · Follow & Summon">
          <FollowSummonPanel nav={host} preset={preset} onDone={noop} />
        </Card>
        <Card title="Host · presenting">
          <FollowSummonPanel nav={presenting} onDone={noop} />
        </Card>
        <Card title="Attendee · following">
          <FollowSummonPanel nav={attendee} onDone={noop} />
        </Card>
        <Card title="Attendee · broke away">
          <FollowSummonPanel nav={brokeAway} onDone={noop} />
        </Card>
        <Card title="More menu">
          <MoreMenuRow nav={presenting} />
          <MoreMenuRow nav={attendee} />
        </Card>
        <Card title="Activities · Polls">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">Polls</span>
            <ActivityLaunchControl
              label="Polls"
              view={preset}
              onOpen={noop}
              navigation={{ ...presenting, openPanel: noop, reveal: noop }}
            />
          </div>
        </Card>
      </div>
    </div>
  );
}
