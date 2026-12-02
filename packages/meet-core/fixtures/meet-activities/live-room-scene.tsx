import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MeetRealtimeServerMessage } from '@tuturuuu/realtime/meet';
import { useState } from 'react';
import { QuizArenaPanel } from '../../src/features/call/components/quiz-arena-panel';
import { useCallQuizArena } from '../../src/features/call/lib/quiz-arena-client';
import { MeetToolProvider } from '../../src/features/call/tools/context';
import { PollsToolPanel } from '../../src/features/call/tools/polls/polls-tool-panel';
import { meetRoomTools } from '../../src/features/call/tools/room-tool-messages';

// Mounts the real Quiz Arena or Polls panel with its real query hooks. Every
// read and action goes over HTTP to /api/meet-call/<id>/…, which the e2e test
// answers with the real room-service reducer; room pushes arrive through the
// real room message handler via `window.__roomMessage`. Each browser context
// is one person: `as=0` is the host, `as=1..n` are participants.
const MEETING_ID = '00000000-0000-4000-8000-000000009999';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const noop = () => {};

declare global {
  interface Window {
    __roomMessage?: (message: MeetRealtimeServerMessage) => void;
  }
}

window.__roomMessage = (message) =>
  meetRoomTools.handleMessage(MEETING_ID, message, {
    sendLiveQa: noop,
    sendSharedTool: noop,
  } as never);

function Arena({ accountId, guest }: { accountId: string; guest: boolean }) {
  const query = useCallQuizArena(MEETING_ID, accountId, true, true);
  return (
    <QuizArenaPanel
      accountId={accountId}
      meetingId={MEETING_ID}
      guest={guest}
      query={query}
      onClose={noop}
    />
  );
}

export function LiveRoomScene({
  tool,
  person,
  guest,
}: {
  tool: 'quiz-arena' | 'polls';
  person: number;
  guest: boolean;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { refetchOnWindowFocus: false } },
      })
  );
  const accountId = id(person);
  return (
    <QueryClientProvider client={client}>
      <MeetToolProvider
        value={{
          meetingId: MEETING_ID,
          accountId,
          requiresAccount: guest,
          canManage: person === 0,
          enabled: true,
          close: noop,
        }}
      >
        <div
          data-testid="live-room-scene"
          className="flex h-screen justify-end bg-muted/40 text-foreground"
        >
          <div className="flex h-full w-full max-w-md flex-col border-l bg-background">
            {tool === 'polls' ? (
              <PollsToolPanel />
            ) : (
              <Arena accountId={accountId} guest={guest} />
            )}
          </div>
        </div>
      </MeetToolProvider>
    </QueryClientProvider>
  );
}
