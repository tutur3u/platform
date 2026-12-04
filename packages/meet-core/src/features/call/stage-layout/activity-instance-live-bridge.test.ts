import {
  EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
  type LiveActivitiesHost,
  type LiveActivitiesSnapshot,
} from '@tuturuuu/realtime/meet';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeLiveActivitiesRoom,
  liveActivitiesRoom,
} from '../tools/live-activities/activities-store';
import {
  applyLiveActivityInstanceToRoom,
  buildLiveActivityRestoreCommand,
  instanceItemCount,
  isLiveActivityRoomEmpty,
  readLiveActivitySnapshotMetadata,
  restoresLiveActivityContent,
} from './activity-instance-live-bridge';

const MEETING_ID = 'bridge-test-meeting';
const ITEM_CHOICE_ID = '00000000-0000-4000-8000-000000000011';
const ITEM_SHORT_ID = '00000000-0000-4000-8000-000000000012';
const ATTEMPT_ID = '00000000-0000-4000-8000-000000000021';

function seedRoom({
  snapshot,
  host,
}: {
  snapshot: LiveActivitiesSnapshot;
  host?: LiveActivitiesHost;
}) {
  const room = liveActivitiesRoom(MEETING_ID);
  room.setManager(true);
  const sent: unknown[] = [];
  let readRequestId: string | undefined;
  room.open((msg) => {
    sent.push(msg);
    if (msg.type === 'activity.read') readRequestId = msg.requestId;
    return true;
  });
  room.receive({
    type: 'activity.snapshot',
    snapshot,
    requestId: readRequestId,
  });
  if (host) {
    room.receive({ type: 'activity.host', host });
  }
  return { room, sent };
}

afterEach(() => {
  closeLiveActivitiesRoom(MEETING_ID);
});

describe('activity-instance-live-bridge', () => {
  it('captures live-assessment items from snapshot combined with host answer keys', () => {
    seedRoom({
      snapshot: {
        ...EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
        assessment: {
          status: 'draft',
          attemptId: ATTEMPT_ID,
          released: false,
          sealed: false,
          items: [
            {
              id: ITEM_CHOICE_ID,
              prompt: '2 + 2 = ?',
              kind: 'choice',
              options: ['3', '4'],
            },
            {
              id: ITEM_SHORT_ID,
              prompt: 'Explain why',
              kind: 'short',
            },
          ],
          counts: {},
        },
      },
      host: {
        assessment: {
          responses: [],
          answers: { [ITEM_CHOICE_ID]: 1 },
        },
        flashcards: { cards: [], progress: [] },
        game: { rounds: [] },
        icebreaker: { hidden: [] },
      },
    });

    expect(
      readLiveActivitySnapshotMetadata(MEETING_ID, 'live-assessment')
    ).toEqual({
      items: [
        { prompt: '2 + 2 = ?', kind: 'choice', options: ['3', '4'], answer: 1 },
        { prompt: 'Explain why', kind: 'short' },
      ],
    });
    expect(isLiveActivityRoomEmpty(MEETING_ID, 'live-assessment')).toBe(false);
  });

  it('treats draft empty live-assessment as empty and non-draft as non-empty', () => {
    seedRoom({ snapshot: EMPTY_LIVE_ACTIVITIES_SNAPSHOT });
    expect(isLiveActivityRoomEmpty(MEETING_ID, 'live-assessment')).toBe(true);

    seedRoom({
      snapshot: {
        ...EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
        assessment: {
          ...EMPTY_LIVE_ACTIVITIES_SNAPSHOT.assessment,
          status: 'open',
        },
      },
    });
    expect(isLiveActivityRoomEmpty(MEETING_ID, 'live-assessment')).toBe(false);
  });

  it('builds and applies restore/clear commands for live activities', () => {
    const { sent } = seedRoom({ snapshot: EMPTY_LIVE_ACTIVITIES_SNAPSHOT });
    expect(
      buildLiveActivityRestoreCommand('live-assessment', {
        items: [{ prompt: 'Q1', kind: 'short' }],
      })
    ).toEqual({
      kind: 'assessment.set',
      items: [{ prompt: 'Q1', kind: 'short' }],
    });
    expect(
      buildLiveActivityRestoreCommand('live-assessment', undefined, true)
    ).toEqual({
      kind: 'assessment.set',
      items: [],
    });

    const applied = applyLiveActivityInstanceToRoom(
      MEETING_ID,
      'live-assessment',
      { items: [{ prompt: 'Q1', kind: 'short' }] },
      { onlyIfEmpty: true }
    );
    expect(applied).toBe(true);
    expect(
      sent.some(
        (m) =>
          typeof m === 'object' &&
          m !== null &&
          (m as { type?: string; command?: { kind?: string } }).type ===
            'activity.command' &&
          (m as { command?: { kind?: string } }).command?.kind ===
            'assessment.set'
      )
    ).toBe(true);
  });

  it('empties the room when a replacing instance has no saved content', () => {
    const { sent } = seedRoom({ snapshot: EMPTY_LIVE_ACTIVITIES_SNAPSHOT });
    expect(
      applyLiveActivityInstanceToRoom(MEETING_ID, 'live-flashcards', {})
    ).toBe(false);
    expect(
      applyLiveActivityInstanceToRoom(
        MEETING_ID,
        'live-flashcards',
        {},
        { replace: true }
      )
    ).toBe(true);
    const commands = sent.flatMap((m) =>
      typeof m === 'object' &&
      m !== null &&
      (m as { type?: string }).type === 'activity.command'
        ? [(m as { command: unknown }).command]
        : []
    );
    expect(commands).toEqual([{ kind: 'flashcards.set', cards: [] }]);
    expect(restoresLiveActivityContent('live-flashcards')).toBe(true);
    expect(restoresLiveActivityContent('polls')).toBe(false);
    expect(
      instanceItemCount('live-flashcards', {
        cards: [{ front: 'a', back: 'b' }],
      })
    ).toBe(1);
    expect(instanceItemCount('live-flashcards', {})).toBe(0);
    expect(instanceItemCount('polls', {})).toBeNull();
  });
});
