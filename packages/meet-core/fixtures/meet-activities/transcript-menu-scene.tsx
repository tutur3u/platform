import type { MeetAiChunk, MeetAiSession } from '@tuturuuu/internal-api';
import { QrCode } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { CallExtras } from '../../src/features/call/components/call-extras';
import { CallMoreMenu } from '../../src/features/call/components/call-more-menu';
import { CallShareFrame } from '../../src/features/call/components/call-short-link-context';
import { ControlButton } from '../../src/features/call/components/control-bar';
import type { FollowSummonNavigation } from '../../src/features/call/components/follow-summon-panel';
import { JoinQrDialog } from '../../src/features/call/components/join-qr-dialog';
import { useRoomNavigationControls } from '../../src/features/call/components/room-navigation-controls';
import { DEFAULT_CAMERA_LOOK } from '../../src/features/call/lib/camera-effects';
import { MeetingAiPanel } from '../../src/features/meeting-ai/meeting-ai-panel';
import { NotesSharingControl } from '../../src/features/meeting-ai/notes-sharing-control';

// The real More menu and Transcript & notes panel over fixed state; only the
// meeting AI hook and the room navigation are stood in for. Open the menu
// with its More button; the panels show idle, live and a plan refusal.
const noop = () => {};
const alone = {
  selfUserId: 'u-you',
  view: { surface: 'stage' },
  surfaceName: 'Stage',
  onStage: true,
  others: [],
  canManage: true,
  allowed: true,
  paused: false,
  leading: null,
  groups: [],
  followers: [],
  following: null,
  presenter: null,
  autoFollow: true,
  autoAccept: true,
  openActivityIds: [],
  sameView: () => false,
  startLeading: noop,
  stopLeading: noop,
  summon: noop,
  closeForEveryone: async () => true,
  follow: noop,
  stopFollowing: noop,
  setAutoFollow: noop,
  setAutoAccept: noop,
} as unknown as FollowSummonNavigation;

const session = (over: Partial<MeetAiSession> = {}): MeetAiSession => ({
  id: 's1',
  user_id: 'u-you',
  created_at: '2026-11-29T09:00:00Z',
  ended_at: null,
  notes_started_at: null,
  notes_status: 'pending',
  notes: null,
  notes_cost_usd: null,
  ...over,
});
const line = (
  sequence: number,
  name: string,
  transcript: string
): MeetAiChunk =>
  ({
    id: `c${sequence}`,
    sequence,
    start_seconds: sequence * 10,
    duration_seconds: 10,
    status: 'completed',
    transcript,
    cost_usd: null,
    segments: [
      {
        speaker: { label: name },
        kind: 'microphone',
        startSeconds: sequence * 10,
        transcript,
      },
    ],
  }) as MeetAiChunk;

function ai({ data, ...over }: Record<string, unknown>) {
  return {
    wsId: 'ws',
    meetingId: 'room',
    data: {
      available: true,
      configured: true,
      canManage: true,
      sessions: [],
      chunks: [],
      model: 'm',
      transcriptionCostUsd: null,
      notesCostUsd: null,
      estimatedCostUsd: null,
      unpricedRequests: null,
      inputTokens: null,
      outputTokens: null,
      ...(data as object),
    },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: noop,
    busy: false,
    phase: null,
    capturing: false,
    captureError: false,
    creditFailure: null,
    recovering: false,
    pendingChunks: 0,
    start: async () => {},
    finish: async () => {},
    ...over,
  } as never;
}

const states = {
  idle: ai({}),
  live: ai({
    capturing: true,
    data: {
      sessions: [session()],
      chunks: [
        line(0, 'Lan Pham', 'Let’s go through the launch checklist first.'),
        line(1, 'Minh Tran', 'QA signed off on the call dock yesterday.'),
        line(2, 'Lan Pham', 'Great. Then the transcript panel is next.'),
      ],
    },
  }),
  refused: ai({
    creditFailure: 'credits_model_not_on_plan',
    data: {
      sessions: [
        session({ ended_at: '2026-11-29T09:30:00Z', notes_status: 'failed' }),
      ],
    },
  }),
};

function Panel({ children }: { children: ReactNode }) {
  // The side panel's default width, inline because Tailwind does not scan
  // fixtures.
  return (
    <div
      className="flex flex-col overflow-hidden rounded-2xl border bg-background"
      style={{ width: '22.5rem', height: '42rem' }}
    >
      {children}
    </div>
  );
}

function Menu() {
  const t = useTranslations('meet.call');
  const [joinQr, setJoinQr] = useState(false);
  const navigation = useRoomNavigationControls(alone);
  return (
    <CallShareFrame
      wsId="ws"
      meetingId="room"
      accountId="u-you"
      canReadWorkspace
    >
      <div
        className="flex items-end justify-center"
        style={{ height: '42rem', width: '22rem' }}
      >
        <CallMoreMenu
          phone={{ chat: null, hand: null }}
          recording={{ on: false, toggle: noop }}
          onOpenTranscript={noop}
          guidance={navigation.menu}
          share={
            <ControlButton
              icon={QrCode}
              label={t('join_qr.title')}
              opens="dialog"
              onClick={() => setJoinQr(true)}
            />
          }
          appearance={
            <CallExtras
              layout="auto"
              look={DEFAULT_CAMERA_LOOK}
              onOpen={noop}
            />
          }
          onOpenSettings={noop}
          presence={{ on: false, onChange: noop }}
        />
        <JoinQrDialog
          open={joinQr}
          onOpenChange={setJoinQr}
          meetingId="room"
          settings={{ shareNotes: false } as never}
        />
      </div>
    </CallShareFrame>
  );
}

export function TranscriptMenuScene() {
  const sharing = (
    <NotesSharingControl wsId="ws" meetingId="room" variant="row" />
  );
  return (
    <main className="flex flex-wrap items-start gap-6 bg-muted/30 p-6">
      <Menu />
      {Object.entries(states).map(([key, value]) => (
        <Panel key={key}>
          <MeetingAiPanel ai={value} inCall onClose={noop} settings={sharing} />
        </Panel>
      ))}
    </main>
  );
}
