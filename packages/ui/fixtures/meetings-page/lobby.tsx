import { ConnectedPrejoin } from '../../../meet-core/src/features/call/prejoin/connected-prejoin';
import { createMeetingTitle } from '../../../meet-core/src/features/call/prejoin/meeting-title-control';
import { OptimisticMeetingLobby } from '../../../meet-core/src/features/call/prejoin/optimistic-meeting-lobby';
import { PrejoinConnecting } from '../../../meet-core/src/features/call/prejoin/prejoin-connecting';
import {
  PrejoinProvider,
  usePrejoin,
} from '../../../meet-core/src/features/call/prejoin/prejoin-context';
import type { MeetRoomController } from '../../../meet-core/src/features/call/lib/room-controller';

/**
 * The instant-meeting pre-join stage in its states: `skeleton` (the meeting
 * is still being created), `ready` and `populated` (the room answered) and
 * `resting` (a member's stage before Join, which opens no room session), so
 * the geometry test can compare them and screenshots can show each.
 */
const noop = () => {};
const asyncNoop = async () => {};
const room = {
  state: {
    role: 'host',
    settings: { transport: 'media' },
    settingsFeatures: [],
    error: null,
    admission: 'admitted',
    title: null,
  },
  connectionStatus: 'open',
  media: {},
  setDisplayName: noop,
  selectDevice: asyncNoop,
  adoptPreview: asyncNoop,
  toggleMicrophone: asyncNoop,
  toggleCamera: asyncNoop,
  updateSettings: noop,
  renameMeeting: noop,
} as unknown as MeetRoomController;

const identity = { title: 'Untitled meeting', displayName: 'Minh Anh' };
const pendingTitle = createMeetingTitle(identity.title);

const PEOPLE = [
  { userId: 'a', displayName: 'Lan Pham' },
  { userId: 'b', displayName: 'Quoc Bao' },
];

function Ready({ populated }: { populated: boolean }) {
  const capture = usePrejoin();
  if (!capture) return null;
  return (
    <ConnectedPrejoin
      canReadWorkspace
      capture={capture}
      defaultDisplayName={identity.displayName}
      joined={false}
      meetingName={identity.title}
      onJoined={noop}
      onLeave={noop}
      onOutputDeviceChange={noop}
      onRetry={noop}
      outputDeviceId=""
      participants={populated ? PEOPLE : []}
      prepareJoin={() => true}
      room={room}
      runMediaAction={async (action) => action()}
    />
  );
}

export function LobbyFixture({ state }: { state: string | null }) {
  if (state === 'resting')
    return (
      <PrejoinProvider
        info={{
          meetingId: 'fixture',
          meetingName: identity.title,
          displayName: identity.displayName,
          leaveHref: '/',
        }}
      >
        <PrejoinConnecting />
      </PrejoinProvider>
    );
  if (state === 'ready' || state === 'populated')
    return (
      <PrejoinProvider
        info={{
          meetingId: 'fixture',
          meetingName: identity.title,
          displayName: identity.displayName,
          leaveHref: '/',
        }}
      >
        <Ready populated={state === 'populated'} />
      </PrejoinProvider>
    );
  return (
    <OptimisticMeetingLobby
      entry={{
        attempt: 1,
        title: pendingTitle,
        displayName: identity.displayName,
        leaveHref: '/',
        status: { kind: state === 'failed' ? 'failed' : 'creating' },
        joinRequested: state === 'pending',
      }}
      onBack={noop}
      onRetry={noop}
    />
  );
}
