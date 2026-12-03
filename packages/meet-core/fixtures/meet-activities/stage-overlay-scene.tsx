import {
  EMPTY_LIVE_ACTIVITIES_MINE,
  EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
  type LiveActivitiesSnapshot,
  type MeetJoinQrPlacement,
  type MeetRealtimeClientMessage,
} from '@tuturuuu/realtime/meet';
import { useState } from 'react';
import { ClassTimerDisplay } from '../../src/features/call/components/class-timer-display';
import type { ClassTimer } from '../../src/features/call/components/class-timer-clock';
import { StageOverlaySlot } from '../../src/features/call/stage-overlay/stage-overlay-slot';
import { StagePinnedQr } from '../../src/features/call/stage-overlay/stage-pinned-qr';
import { StageTimerPill } from '../../src/features/call/stage-overlay/stage-timer-pill';
import { MeetToolProvider } from '../../src/features/call/tools/context';
import { liveActivitiesRoom } from '../../src/features/call/tools/live-activities/activities-store';
import { FlashcardsPanel } from '../../src/features/call/tools/live-activities/flashcards/flashcards-panel';

// Scene params: role=host|guest, study=1, timer=calm|warning|critical|ended|paused,
// pin=<placement>|off, hide=always (a pin that stays), view=stage|timer-panel.
const MEETING = '00000000-0000-4000-8000-0000000000f1';
const SELF = '11111111-1111-4111-8111-111111111111';
const DECK = [
  { id: '55555555-5555-4555-8555-555555555551', front: 'hi', back: 'hello' },
  {
    id: '55555555-5555-4555-8555-555555555552',
    front: 'Photosynthesis',
    back: 'Plants turn light, water and carbon dioxide into sugar and oxygen.',
  },
  {
    id: '55555555-5555-4555-8555-555555555553',
    front: 'Mitosis',
    back: 'One cell divides into two identical cells.',
  },
];
const LEFT = {
  calm: 240_000,
  warning: 42_000,
  critical: 7_000,
  ended: 0,
  paused: 95_000,
} as const;

function timerFor(kind: keyof typeof LEFT): ClassTimer {
  const now = Date.now();
  return {
    id: 'fixture-timer',
    status:
      kind === 'ended' ? 'ended' : kind === 'paused' ? 'paused' : 'running',
    durationMs: 300_000,
    remainingMs: LEFT[kind],
    endsAt: new Date(now + LEFT[kind]).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
}

/** A local room for the flashcards panel: commands update the snapshot at once. */
function useFixtureRoom(host: boolean, study: boolean) {
  const [store] = useState(() => {
    const room = liveActivitiesRoom(MEETING);
    let flashcards: LiveActivitiesSnapshot['flashcards'] = {
      cards: DECK.map(({ id, front, back }) =>
        host || study ? { id, front, back } : { id, front }
      ),
      index: 0,
      flipped: false,
      study,
    };
    let known: string[] = host ? [] : [DECK[1]!.id];
    const publish = (requestId?: string) => {
      room.receive({
        type: 'activity.snapshot',
        snapshot: { ...EMPTY_LIVE_ACTIVITIES_SNAPSHOT, flashcards },
        requestId,
      });
      room.receive({
        type: 'activity.mine',
        mine: { ...EMPTY_LIVE_ACTIVITIES_MINE, flashcards: { known } },
      });
      if (host)
        room.receive({
          type: 'activity.host',
          host: {
            assessment: { responses: [], answers: {} },
            flashcards: {
              cards: DECK,
              progress: [{ participantId: SELF, known: 1 }],
            },
            game: { rounds: [] },
            icebreaker: { hidden: [] },
          },
        });
    };
    room.setManager(host);
    room.open((message: MeetRealtimeClientMessage) => {
      if (message.type === 'activity.read')
        queueMicrotask(() => publish(message.requestId));
      if (message.type !== 'activity.command') return true;
      const { command } = message;
      if (command.kind === 'flashcards.show')
        flashcards = {
          ...flashcards,
          index: command.index,
          flipped: command.flipped,
        };
      if (command.kind === 'flashcards.study')
        flashcards = { ...flashcards, study: command.open };
      if (command.kind === 'flashcards.mark')
        known = command.known
          ? [...known, command.cardId]
          : known.filter((id) => id !== command.cardId);
      queueMicrotask(() => publish());
      return true;
    });
    return room;
  });
  return store;
}

export function StageOverlayScene({ params }: { params: URLSearchParams }) {
  const host = params.get('role') !== 'guest';
  const timerKind = (params.get('timer') ?? 'warning') as keyof typeof LEFT;
  const pin = params.get('pin') ?? 'bottom-right';
  useFixtureRoom(host, params.get('study') === '1');
  const [timer] = useState(() =>
    timerFor(timerKind in LEFT ? timerKind : 'warning')
  );
  if (params.get('view') === 'timer-panel')
    return (
      <div className="@container mx-auto grid max-w-3xl gap-4 p-6">
        <ClassTimerDisplay timer={timer} />
      </div>
    );
  const entries = [
    {
      id: 'timer',
      placement: 'top-center' as const,
      label: 'Class timer',
      node: <StageTimerPill timer={timer} />,
    },
    ...(pin === 'off'
      ? []
      : [
          {
            id: 'join-qr',
            placement: pin as MeetJoinQrPlacement,
            label: 'Scan to join',
            node: (
              <StagePinnedQr
                meetingId={MEETING}
                origin="https://tuturuuu.com"
                settings={{
                  shareNotes: false,
                  joinQrPinned: true,
                  joinQrPlacement: pin as MeetJoinQrPlacement,
                  joinQrAutoHide: params.get('hide') === 'always' ? null : 5,
                  joinQrShownAt: new Date().toISOString(),
                }}
                onSettings={host ? () => {} : undefined}
              />
            ),
          },
        ]),
  ];
  return (
    <div
      className="relative h-screen bg-background p-4"
      data-testid="fixture-stage"
    >
      <MeetToolProvider
        value={{
          meetingId: MEETING,
          accountId: SELF,
          requiresAccount: false,
          canManage: host,
          enabled: true,
          selfUserId: SELF,
          people: { [SELF]: { displayName: 'Player 1' } },
          close: () => {},
        }}
      >
        <div className="flex h-full flex-col overflow-hidden rounded-2xl border bg-card">
          <FlashcardsPanel meetingId={MEETING} />
        </div>
      </MeetToolProvider>
      <StageOverlaySlot entries={entries} />
    </div>
  );
}
