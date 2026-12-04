// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { retryClientChunkLoad } from '@tuturuuu/utils/client-chunk-load';
import { NextIntlClientProvider } from 'next-intl';
import { Component, lazy, type ReactNode, Suspense, useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ActivityLayer } from '../stage-layout/activity-layer';
import { CallPanelBoundary } from './call-panel-boundary';
import { ReactionPicker } from './call-reactions';
import { SidePanel } from './side-panel';
import { ResizableCallPanel } from './resizable-call-panel';

vi.mock(
  'next/dynamic',
  () => import('../../../../../../apps/meet/src/runtime/next-dynamic')
);
vi.mock('@tuturuuu/ui/chat/ai-message-markdown', () => {
  throw new TypeError('Failed to fetch markdown chunk');
});

vi.mock('./conversation-panel', () => ({
  ConversationPanel: () => {
    throw new Error('Chat panel failed');
  },
}));
vi.mock('./participants-panel', () => ({ ParticipantsPanel: () => null }));
vi.mock('./control-bar', () => ({ controlButtonClass: '' }));
vi.mock('./control-button', () => ({ useCloseCallOverflow: () => undefined }));
vi.mock('../reactions/emoji-browser', () => {
  throw new TypeError('Failed to fetch emoji chunk');
});

const { ChatMessageBody } = await import('./chat-message-body');

/** Stands in for the room route's boundary, the "Unable to connect" screen. */
class RouteBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <p>{messages.meet.call.join_error_title}</p>
    ) : (
      this.props.children
    );
  }
}

const panelState = { failing: false };
function FlakyPanel() {
  if (panelState.failing) throw new Error('panel render failed');
  return <p>Panel content</p>;
}

function Room({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <RouteBoundary>
        <main>Call stage</main>
        {children}
      </RouteBoundary>
    </NextIntlClientProvider>
  );
}

function Call({ panel }: { panel: ReactNode }) {
  return (
    <Room>
      <ResizableCallPanel label="Chat" onClose={() => undefined}>
        {panel}
      </ResizableCallPanel>
    </Room>
  );
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps a panel failure inside the panel and retries it in place', () => {
  panelState.failing = true;
  render(<Call panel={<FlakyPanel />} />);
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(screen.queryByText(messages.meet.call.join_error_title)).toBeNull();
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(messages.meet.call.panel_error_title);
  panelState.failing = false;
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.panel_error_retry })
  );
  expect(screen.getByText('Panel content')).toBeTruthy();
  expect(screen.getByText('Call stage')).toBeTruthy();
});

it('shows chat messages as plain text and logs a shared renderer rejection once', async () => {
  render(
    <Call
      panel={
        <>
          <ChatMessageBody body={'hello **team**\nsecond line'} />
          <ChatMessageBody assistant body="An answer from Mira" />
        </>
      }
    />
  );
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(messages.meet.call.join_error_title)).toBeNull();
  expect((await screen.findByText(/hello \*\*team\*\*/u)).textContent).toBe(
    'hello **team**\nsecond line'
  );
  expect(await screen.findByText('An answer from Mira')).toBeTruthy();
  // The text shows while the renderer loads; its rejection is logged once.
  await waitFor(() =>
    expect(
      vi
        .mocked(console.error)
        .mock.calls.filter(
          ([message]) => message === 'Meet call panel failed to render'
        )
    ).toHaveLength(1)
  );
  expect(screen.getByText('An answer from Mira')).toBeTruthy();
});

/** Sibling effects all run, so one boundary catches each of them. */
function FailingEffect() {
  useEffect(() => {
    throw new Error('effect failed');
  }, []);
  return null;
}

it('logs once for a boundary that catches several errors', () => {
  render(
    <Room>
      <CallPanelBoundary>
        <FailingEffect />
        <FailingEffect />
      </CallPanelBoundary>
    </Room>
  );
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(
    vi
      .mocked(console.error)
      .mock.calls.filter(
        ([message]) => message === 'Meet call panel failed to render'
      )
  ).toHaveLength(1);
});

const noop = () => undefined;

it('keeps the side panel header and call stage when the chat panel fails', () => {
  render(
    <Room>
      <SidePanel
        accountId="account"
        approved={[]}
        canManage={false}
        chat={[]}
        meetingId="meeting"
        onClose={noop}
        onDecideAdmission={noop}
        onForget={noop}
        onMute={noop}
        onRemove={noop}
        onSendChat={async () => ({ id: 'message' })}
        panel="chat"
        participants={[]}
        selfUserId={null}
        stage={{ activeSpeakerIds: [], raisedHandUserIds: [] }}
        waiting={[]}
      />
    </Room>
  );
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: messages.meet.call.close_panel })
  ).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain(
    messages.meet.call.panel_error_title
  );
});

function Activity({
  activityId,
  children,
}: {
  activityId: string;
  children: ReactNode;
}) {
  return (
    <Room>
      <ActivityLayer
        activityId={activityId}
        title="Activity"
        style={{}}
        visible
        maximized={false}
        slot={null}
        canMaximize={false}
        onToggleMaximize={noop}
        onClose={noop}
        onHeaderTitle={noop}
      >
        {children}
      </ActivityLayer>
    </Room>
  );
}

it('keeps the call stage and inline retry when an activity render fails', () => {
  panelState.failing = true;
  render(
    <Activity activityId="board">
      <FlakyPanel />
    </Activity>
  );
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain(
    messages.meet.call.panel_error_title
  );
});

it.each([
  [
    'board',
    Object.assign(new Error('Unavailable'), { name: 'ChunkLoadError' }),
  ],
  ['document', new TypeError('Failed to fetch dynamically imported module')],
])(
  'offers reload when the %s import still fails after one retry',
  async (activityId, error) => {
    const load = vi
      .fn<() => Promise<{ default: () => ReactNode }>>()
      .mockRejectedValue(error);
    const Panel = lazy(() => retryClientChunkLoad(load));
    render(
      <Activity activityId={activityId}>
        <Suspense fallback={null}>
          <Panel />
        </Suspense>
      </Activity>
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      messages.meet.call.panel_reload_title
    );
    expect(
      screen.getByRole('button', {
        name: messages.meet.call.panel_reload_action,
      })
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: messages.meet.call.panel_error_retry,
      })
    ).toBeNull();
    expect(screen.getByText('Call stage')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  }
);

it('recovers a transient collaboration import without reloading the call', async () => {
  const load = vi
    .fn<() => Promise<{ default: () => ReactNode }>>()
    .mockRejectedValueOnce(new TypeError('Importing a module script failed.'))
    .mockResolvedValueOnce({ default: () => <p>Collaboration content</p> });
  const Panel = lazy(() => retryClientChunkLoad(load));
  render(
    <Activity activityId="document">
      <Suspense fallback={null}>
        <Panel />
      </Suspense>
    </Activity>
  );
  expect(await screen.findByText('Collaboration content')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

it('does not retry a module evaluation bug', async () => {
  const error = new ReferenceError('module initialization failed');
  const load = vi.fn().mockRejectedValue(error);
  await expect(retryClientChunkLoad(load)).rejects.toBe(error);
  expect(load).toHaveBeenCalledOnce();
});

it('escapes markup in a message when the renderer chunk cannot load', async () => {
  const body = '<img src=x onerror="window.chatFallbackRan=true">';
  const { container } = render(
    <Call panel={<ChatMessageBody body={body} />} />
  );
  expect((await screen.findByText(body)).textContent).toBe(body);
  expect(container.querySelector('img')).toBeNull();
});

it('keeps the stage and quick reactions when the emoji chunk cannot load', async () => {
  render(
    <Room>
      <ReactionPicker react={noop} reactEmoji={noop} />
    </Room>
  );
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.reaction_more })
  );
  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toContain(
      messages.meet.call.panel_error_title
    );
  });
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: messages.meet.call.reaction_like })
  ).toBeTruthy();
});
