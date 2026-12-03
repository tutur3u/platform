import { Users } from '@tuturuuu/icons';
import type {
  MeetRealtimePresence,
  MeetRealtimeWaitingParticipant,
  MeetRoomSettings,
} from '@tuturuuu/realtime/meet';
import { useTranslations } from 'next-intl';
import { ParticipantsPanel } from '../../src/features/call/components/participants-panel';
import { CallPanelHeader } from '../../src/features/call/tools/tool-ui';

// The real people tab (header, groups, rows, waiting room and row menus) over
// a fixed room, as a host with people waiting and as an attendee.
const noop = () => {};
const media = (audioEnabled: boolean, videoEnabled: boolean) => ({
  audioEnabled,
  videoEnabled,
  screenEnabled: false,
});
const person = (
  userId: string,
  displayName: string,
  patch: Partial<MeetRealtimePresence> = {}
) =>
  ({
    userId,
    displayName,
    role: 'speaker',
    joinedAt: '',
    lastSeenAt: '',
    media: media(true, true),
    ...patch,
  }) as MeetRealtimePresence;

const participants = [
  person('u-host', 'Host', { role: 'host' }),
  person('u-player-2', 'Player 2', {
    canManageParticipants: true,
    media: media(false, true),
  }),
  person('u-player-3', 'Player 3'),
  person('u-player-4', 'Player 4', { guest: true, media: media(false, false) }),
  person('u-player-5', 'Player 5', {
    external: true,
    followingUserId: 'u-host',
    media: media(true, false),
  }),
  person('u-player-6', 'Player 6', { role: 'viewer' }),
  person('u-player-7', 'Player 7', {
    role: 'viewer',
    activeActivityId: 'tool:polls',
  }),
  person('u-player-8', 'Player 8', { role: 'viewer' }),
];
const waiting: MeetRealtimeWaitingParticipant[] = [
  { userId: 'w-player-9', displayName: 'Player 9', requestedAt: '' },
  {
    userId: 'w-guest',
    displayName: 'Guest',
    requestedAt: '',
    guest: true,
    unverified: true,
  },
];
const settings = { transport: 'media' } as MeetRoomSettings;
const stage = {
  raisedHandUserIds: ['u-player-6', 'u-player-3'],
  activeSpeakerIds: ['u-player-3'],
};
const navigation = {
  allowed: true,
  paused: false,
  leading: null,
  summon: noop,
  startLeading: noop,
};

function PeopleTab({
  title,
  selfUserId,
  manage,
}: {
  title: string;
  selfUserId: string;
  manage: boolean;
}) {
  const t = useTranslations('meet.call');
  return (
    <section className="grid content-start gap-2">
      <h2 className="font-semibold text-muted-foreground text-xs">{title}</h2>
      <div
        className="flex flex-col overflow-hidden rounded-2xl border bg-background shadow-sm"
        style={{ width: '22rem', height: '44rem' }}
      >
        <CallPanelHeader
          icon={Users}
          title={t('participants', { count: participants.length })}
          subtitle={
            manage
              ? t('people_panel.waiting_count', { count: waiting.length })
              : undefined
          }
          closeLabel={t('close_panel')}
          onClose={noop}
        />
        <ParticipantsPanel
          approved={[]}
          canManage={manage}
          isHost={manage}
          onAdmitAll={noop}
          onDenyAll={noop}
          onDecideAdmission={noop}
          onForget={noop}
          onMute={noop}
          onRemove={noop}
          onPromote={noop}
          onSettingsChange={manage ? noop : undefined}
          settings={settings}
          participants={participants}
          raisedHandUserIds={stage.raisedHandUserIds}
          activeSpeakerIds={stage.activeSpeakerIds}
          navigation={manage ? navigation : undefined}
          selfUserId={selfUserId}
          waiting={manage ? waiting : []}
        />
      </div>
    </section>
  );
}

export function PeopleScene() {
  return (
    <div className="flex min-h-screen flex-wrap items-start gap-6 bg-muted/30 p-6 text-foreground">
      <PeopleTab title="Host" selfUserId="u-host" manage />
      <PeopleTab title="Attendee" selfUserId="u-player-6" manage={false} />
    </div>
  );
}
