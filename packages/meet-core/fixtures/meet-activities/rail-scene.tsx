import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import {
  ActivityLaunchControl,
  type ActivityNavigation,
} from '../../src/features/call/components/activity-launch-control';
import { ParticipantTile } from '../../src/features/call/components/participant-tile';
import { PeopleRailHeader } from '../../src/features/call/components/people-rail-controls';
import { ActivityPresenceRow } from '../../src/features/call/stage-layout/activity-presence';

// The people rail beside an open activity: tiles with and without an
// activity chip, the rail header, the pane-header presence stack and the
// Open launch control in its filled and outlined forms.
const noop = () => {};
const people = [2, 3, 4, 5, 6].map((n) => ({
  userId: `00000000-0000-4000-8000-00000000000${n}`,
  displayName: `Player ${n}`,
}));

const navigation = {
  allowed: true,
  others: people,
  paused: false,
  summon: noop,
  openPanel: noop,
  reveal: noop,
} as unknown as ActivityNavigation;

const badges = [
  { title: 'Polls' },
  { title: 'Whiteboard' },
  undefined,
  { title: 'Polls', following: true },
];

const participant = (index: number) => ({
  userId: people[index]!.userId,
  displayName: people[index]!.displayName,
  role: 'speaker' as const,
  joinedAt: '2026-11-27T00:00:00.000Z',
  lastSeenAt: '2026-11-27T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
});

export function RailScene() {
  return (
    <div className="flex min-h-screen gap-6 bg-background p-4 text-foreground">
      <div className="grid content-start gap-4" data-testid="rail-controls">
        <div className="flex items-center gap-3" data-testid="launch-filled">
          <ActivityLaunchControl
            label="Polls"
            view={{ kind: 'tool', toolId: 'polls' } as unknown as MeetRoomView}
            navigation={navigation}
            onOpen={noop}
          />
          <ActivityLaunchControl
            label="Whiteboard"
            view={
              { kind: 'tool', toolId: 'whiteboard' } as unknown as MeetRoomView
            }
            navigation={navigation}
            onOpen={noop}
            active={false}
          />
          <ActivityLaunchControl
            label="Timers"
            view={null}
            navigation={navigation}
            onOpen={noop}
            active={false}
          />
        </div>
        <div
          className="flex h-10 items-center gap-2 border-b px-2"
          data-testid="pane-header-presence"
        >
          <span className="font-semibold text-sm">Polls</span>
          <ActivityPresenceRow activityId="polls" people={people} />
          <ActivityPresenceRow
            activityId="whiteboard"
            people={people.slice(0, 2)}
          />
        </div>
      </div>
      <div
        data-activity-video-rail=""
        data-testid="people-rail"
        className="relative flex w-60 shrink-0 flex-col"
      >
        <PeopleRailHeader
          title="People (4)"
          hideLabel="Hide people"
          onHide={noop}
        />
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-1">
          {badges.map((badge, index) => (
            <ParticipantTile
              key={people[index]!.userId}
              participant={participant(index)}
              presenceOnly
              resumePlaybackLabel="Resume"
              activityBadge={badge}
              className="aspect-video w-full shrink-0"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
