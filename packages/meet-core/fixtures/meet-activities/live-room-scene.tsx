import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  MeetRealtimeClientMessage,
  MeetRealtimeServerMessage,
} from '@tuturuuu/realtime/meet';
import { Toaster } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { QuizArenaPanel } from '../../src/features/call/components/quiz-arena-panel';
import { useCallQuizArena } from '../../src/features/call/lib/quiz-arena-client';
import { ActivityPaneContext } from '../../src/features/call/stage-layout/activity-pane-context';
import { MeetToolProvider } from '../../src/features/call/tools/context';
import { liveActivitiesRoom } from '../../src/features/call/tools/live-activities/activities-store';
import { AssessmentPanel } from '../../src/features/call/tools/live-activities/assessment/assessment-panel';
import { ParleyPanel } from '../../src/features/call/tools/live-activities/parley/parley-panel';
import { PollsToolPanel } from '../../src/features/call/tools/polls/polls-tool-panel';
import { ScenarioRoomProvider } from '../../src/features/call/scenario-room/scenario-room-context';
import { meetRoomTools } from '../../src/features/call/tools/room-tool-messages';
import { ScopedPage } from '../../src/features/meet-settings/scoped-page';

// Mounts the real Quiz Arena, Polls, Assessment or Scenario practice panel
// with its real hooks. `scenario=dedicated` mounts it in a dedicated scenario
// room, whose locked card the test serves at /api/meet-call/<id>/scenario.
// `public=1` adds the settings page with the host's link preview, as it opens
// outside the call: read and written through /api/meet-call/<id>/settings.
// Quiz Arena and Polls read and act over HTTP to /api/meet-call/<id>/…, which
// the e2e test answers with the real room-service reducer; room pushes arrive
// through the real room message handler via `window.__roomMessage`. The
// assessment's socket frames go to the test through `window.__activitySend`
// and come back through `window.__activityMessage`, answered by the real
// live-activities reducer. Each browser context is one person: `as=0` is the
// host, `as=1..n` are participants.
const MEETING_ID = '00000000-0000-4000-8000-000000009999';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const noop = () => {};

declare global {
  interface Window {
    __roomMessage?: (message: MeetRealtimeServerMessage) => void;
    __activitySend?: (message: MeetRealtimeClientMessage) => void;
    __activityMessage?: (message: MeetRealtimeServerMessage) => void;
  }
}

window.__roomMessage = (message) =>
  meetRoomTools.handleMessage(MEETING_ID, message, {
    sendLiveQa: noop,
    sendSharedTool: noop,
  } as never);

/** Joins the room's live activities over the test's socket stand-in. */
function useActivitiesSocket(manager: boolean) {
  useState(() => {
    const store = liveActivitiesRoom(MEETING_ID);
    store.setManager(manager);
    window.__activityMessage = (message) => store.receive(message);
    store.open((message) => {
      window.__activitySend?.(message);
      return true;
    });
    return store;
  });
}

function Assessment({ manager }: { manager: boolean }) {
  useActivitiesSocket(manager);
  return <AssessmentPanel onClose={noop} />;
}

function Parley({ manager }: { manager: boolean }) {
  useActivitiesSocket(manager);
  const search = new URLSearchParams(location.search);
  const dedicated = search.get('scenario') === 'dedicated';
  return (
    <ScenarioRoomProvider
      scenarioRoom={dedicated}
      scenarioSessionMode={dedicated ? 'dedicated' : null}
      isHost={manager}
      canReadNotes={false}
    >
      <ParleyPanel onClose={noop} />
      {manager && search.get('public') === '1' && (
        <>
          <ScopedPage
            onScopeChange={noop}
            page="joining"
            scope="meeting"
            surface={{
              account: { id: id(0) },
              meeting: { host: true, id: MEETING_ID },
              place: 'meeting',
            }}
          />
          <Toaster />
        </>
      )}
    </ScenarioRoomProvider>
  );
}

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
  tool: 'quiz-arena' | 'polls' | 'assessment' | 'parley';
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
  // `pane=wide` fills the window, as a maximized stage pane does.
  const wide = new URLSearchParams(location.search).get('pane') === 'wide';
  return (
    <QueryClientProvider client={client}>
      <MeetToolProvider
        value={{
          meetingId: MEETING_ID,
          accountId,
          requiresAccount: guest,
          canManage: person === 0,
          canRunActivities: person === 0,
          selfUserId: accountId,
          people: Object.fromEntries(
            [0, 1, 2, 3].map((n) => [
              id(n),
              { displayName: n ? `Player ${n}` : 'Host' },
            ])
          ),
          enabled: true,
          close: noop,
        }}
      >
        <div
          data-testid="live-room-scene"
          className="flex h-screen justify-end bg-muted/40 text-foreground"
        >
          <div
            className={
              wide
                ? 'flex h-full w-full flex-col bg-background'
                : 'flex h-full w-full max-w-md flex-col border-l bg-background'
            }
          >
            <ActivityPaneContext
              value={
                wide
                  ? {
                      activityId: `tool:${tool}`,
                      title: tool,
                      active: true,
                      visible: true,
                      sizeClass: 'wide',
                      short: false,
                      maximized: true,
                      headerSlot: null,
                      toggleMaximize: noop,
                      close: noop,
                    }
                  : null
              }
            >
              {tool === 'polls' ? (
                <PollsToolPanel />
              ) : tool === 'assessment' ? (
                <Assessment manager={person === 0} />
              ) : tool === 'parley' ? (
                <Parley manager={person === 0} />
              ) : (
                <Arena accountId={accountId} guest={guest} />
              )}
            </ActivityPaneContext>
          </div>
        </div>
      </MeetToolProvider>
    </QueryClientProvider>
  );
}
