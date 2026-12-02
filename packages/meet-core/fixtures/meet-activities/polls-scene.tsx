import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  PollsView,
  ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { useState } from 'react';
import { pollsKey } from '../../src/features/call/lib/polls-client';
import { ActivityPaneContext } from '../../src/features/call/stage-layout/activity-pane-context';
import {
  ActivityStopProvider,
  ActivityStopScope,
  useActivityStopControl,
} from '../../src/features/call/stage-layout/activity-stop';
import { PaneCloseMenu } from '../../src/features/call/stage-layout/pane-close-menu';
import { MeetToolProvider } from '../../src/features/call/tools/context';
import { PollsToolPanel } from '../../src/features/call/tools/polls/polls-tool-panel';

// Renders the real polls panel from a seeded query cache; the panel never
// fetches because the tool context is disabled. `view` picks the state and
// `layout=stage` mounts it inside a stage pane instead of the side panel.
const MEETING_ID = 'fixture-meeting';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const lunch: ProjectedPoll = {
  id: id(1),
  kind: 'poll',
  status: 'active',
  type: 'single_choice',
  question: 'Which topic should we review next?',
  options: [
    { id: id(11), label: 'Fractions' },
    { id: id(12), label: 'Decimals' },
    { id: id(13), label: 'Percentages' },
  ],
  anonymous: false,
  resultsVisible: false,
  myResponse: null,
  results: {
    responseCount: 18,
    tally: [
      { label: 'Fractions', count: 9 },
      { label: 'Decimals', count: 6 },
      { label: 'Percentages', count: 3 },
    ],
  },
};
const tools: ProjectedPoll = {
  id: id(2),
  kind: 'poll',
  status: 'active',
  type: 'multiple_choice',
  maxChoices: 2,
  question: 'Which tools did you use this week?',
  options: [
    { id: id(21), label: 'Whiteboard' },
    { id: id(22), label: 'Shared document' },
    { id: id(23), label: 'Quiz Arena' },
    { id: id(24), label: 'Breakout rooms' },
  ],
  anonymous: true,
  resultsVisible: true,
  myResponse: null,
  results: {
    responseCount: 12,
    tally: [
      { label: 'Whiteboard', count: 8 },
      { label: 'Shared document', count: 7 },
      { label: 'Quiz Arena', count: 5 },
      { label: 'Breakout rooms', count: 2 },
    ],
  },
};
const feedback: ProjectedPoll = {
  id: id(3),
  kind: 'poll',
  status: 'closed',
  type: 'open_text',
  question: 'What should we change for next class?',
  anonymous: true,
  resultsVisible: false,
  myResponse: null,
  results: {
    responseCount: 3,
    tally: [],
    answers: [
      'More practice problems before the quiz.',
      'Slower pace on the second example.',
      'Keep the breakout discussion, it helped a lot.',
    ],
  },
};
const draft: ProjectedPoll = {
  ...lunch,
  id: id(4),
  status: 'draft',
  question: 'How confident are you with ratios?',
  options: [
    { id: id(41), label: 'Very confident' },
    { id: id(42), label: 'Somewhat' },
    { id: id(43), label: 'Not yet' },
  ],
  results: { responseCount: 0, tally: [] },
};

const VIEWS: Record<string, PollsView> = {
  empty: { canManage: true, polls: [] },
  composer: { canManage: true, polls: [] },
  host: {
    canManage: true,
    polls: [lunch, draft, { ...feedback }],
  },
  'attendee-single': {
    canManage: false,
    polls: [{ ...lunch, results: null }],
  },
  'attendee-multi': {
    canManage: false,
    polls: [{ ...tools, resultsVisible: false, results: null }],
  },
  results: {
    canManage: false,
    polls: [
      {
        ...tools,
        myResponse: { type: 'multiple_choice', optionIds: [id(21), id(23)] },
      },
    ],
  },
  closed: {
    canManage: false,
    polls: [
      feedback,
      {
        ...lunch,
        status: 'closed',
        myResponse: { type: 'single_choice', optionId: id(11) },
      },
    ],
  },
};

/** The pane header's close control, fed by the panel's running-poll stop. */
function StagePaneHeader() {
  const control = useActivityStopControl('tool:polls', 'Polls');
  return (
    <header className="flex items-center justify-between border-b px-3 py-2">
      <h2 className="font-semibold text-sm">Polls</h2>
      <PaneCloseMenu
        title="Polls"
        onClose={() => {}}
        onCloseForEveryone={() => {}}
        onStopAndClose={control.stopAndClose}
        stopping={control.stopping}
      />
    </header>
  );
}

export function PollsScene({ view, stage }: { view: string; stage: boolean }) {
  const data = VIEWS[view] ?? VIEWS.host!;
  const [client] = useState(() => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(pollsKey(MEETING_ID, view), data);
    return queryClient;
  });
  const panel = (
    <QueryClientProvider client={client}>
      <MeetToolProvider
        value={{
          meetingId: MEETING_ID,
          accountId: view,
          requiresAccount: false,
          canManage: data.canManage,
          enabled: false,
          close: () => {},
        }}
      >
        <PollsToolPanel />
      </MeetToolProvider>
    </QueryClientProvider>
  );
  return (
    <div
      data-testid="polls-scene"
      className="flex h-screen justify-end bg-muted/40 text-foreground"
    >
      {stage ? (
        <div className="m-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-background">
          <ActivityStopProvider>
            <StagePaneHeader />
            <ActivityStopScope activityId="tool:polls">
              <ActivityPaneContext
                value={{
                  activityId: 'tool:polls',
                  title: 'Polls',
                  active: true,
                  visible: true,
                  sizeClass: 'wide',
                  short: false,
                  maximized: true,
                  headerSlot: null,
                  toggleMaximize: () => {},
                  close: () => {},
                }}
              >
                {panel}
              </ActivityPaneContext>
            </ActivityStopScope>
          </ActivityStopProvider>
        </div>
      ) : (
        panel
      )}
    </div>
  );
}
