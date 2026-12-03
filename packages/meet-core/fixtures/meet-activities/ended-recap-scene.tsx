import { useQueryClient } from '@tanstack/react-query';
import type { MeetAiChunk, MeetAiSession } from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { useState } from 'react';
import { CallEnded } from '../../src/features/call/components/call-ended';

// The meeting recap over fixed host data: two transcript sessions whose notes
// failed, one partial session with notes, a meeting document, a whiteboard
// and two recordings. `?scene=ended-recap&view=<host|empty|left>`.
const ACTOR = 'u-host';
const WS = 'ws-fixture';
const MEETING = 'meeting-fixture';

const session = (over: Partial<MeetAiSession>): MeetAiSession => ({
  id: 's1',
  user_id: ACTOR,
  created_at: '2026-12-03T09:00:00Z',
  ended_at: '2026-12-03T09:20:00Z',
  notes_started_at: null,
  notes_status: 'completed',
  notes: null,
  notes_cost_usd: null,
  ...over,
});

const lines: [string, string][] = [
  ['Linh', 'Let us lock the launch checklist for next week.'],
  ['Minh', 'QA approved the call controls yesterday.'],
  ['Linh', 'Docs need the new recap screenshots before Friday.'],
  ['An', 'I will send the preview build to the team tonight.'],
];
const chunks = lines.map(
  ([name, transcript], sequence) =>
    ({
      id: `c${sequence}`,
      sequence,
      start_seconds: sequence * 30,
      duration_seconds: 30,
      status: 'completed',
      transcript,
      cost_usd: null,
      segments: [
        {
          speaker: { label: name, kind: 'microphone' },
          kind: 'microphone',
          startSeconds: sequence * 30,
          transcript,
        },
      ],
    }) as unknown as MeetAiChunk
);

function aiState(empty: boolean) {
  return {
    available: true,
    configured: true,
    canManage: true,
    model: 'fixture',
    transcriptionCostUsd: null,
    notesCostUsd: null,
    sessions: empty
      ? []
      : [
          session({
            id: 's1',
            notes: {
              incomplete: true,
              summary:
                'The team agreed to launch the recap next week, after QA signs off and the docs carry the new screenshots.',
              decisions: ['Launch the recap next Tuesday'],
              actionItems: [],
              openQuestions: ['Do guests need a recap link?'],
            },
          }),
          session({
            id: 's2',
            created_at: '2026-12-03T09:25:00Z',
            ended_at: '2026-12-03T09:40:00Z',
            notes_status: 'failed',
          }),
          session({
            id: 's3',
            created_at: '2026-12-03T09:45:00Z',
            ended_at: '2026-12-03T09:58:00Z',
            notes_status: 'failed',
          }),
        ],
    chunks: empty ? [] : chunks,
  };
}

export function EndedRecapScene({ view }: { view: string | null }) {
  const client = useQueryClient();
  const empty = view === 'empty';
  // Seeded once so the fixture never reaches a server. The recap re-reads
  // documents, boards and recordings on every mount, so the fixture answers
  // those routes; anything else stays pending.
  useState(() => {
    const recap = {
      document: { documentId: empty ? null : 'doc-1' },
      whiteboard: {
        links: empty ? [] : [{ boardId: 'board-1', title: 'Launch plan' }],
      },
      recording: {
        recordings: empty
          ? []
          : [
              {
                sessionId: 'r1',
                startedAt: '2026-12-03T09:00:00Z',
                endedAt: '2026-12-03T09:42:00Z',
                status: 'ready',
              },
              {
                sessionId: 'r2',
                startedAt: '2026-12-03T09:45:00Z',
                status: 'uploading',
              },
            ],
      },
    };
    globalThis.fetch = (input) => {
      const url = new URL(
        String(input instanceof Request ? input.url : input),
        'http://fixture.local'
      );
      const route = url.pathname.split('/').at(-1) as keyof typeof recap;
      return route in recap
        ? Promise.resolve(Response.json(recap[route]))
        : new Promise<Response>(() => undefined);
    };
    const seed = (key: readonly unknown[], data: unknown) => {
      client.setQueryDefaults(key as unknown[], {
        staleTime: Infinity,
        refetchOnWindowFocus: false,
      });
      client.setQueryData(key, data);
    };
    seed(['meet-ai', ACTOR, WS, MEETING], aiState(empty));
    seed(['meet-call-rating', ACTOR, MEETING], { rating: 4 });
  });
  return (
    <WorkspaceVisibilityProvider actorId={ACTOR}>
      <CallEnded
        accountId={ACTOR}
        lifecycle={view === 'left' ? 'live' : 'ended'}
        canManage
        canReadNotes
        wsId={WS}
        meetingId={MEETING}
        meetingName="Weekly product sync"
        startedAt="2026-12-03T09:00:00Z"
        backHref="/"
      />
    </WorkspaceVisibilityProvider>
  );
}
