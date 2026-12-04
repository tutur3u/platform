// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  ActivityPaneContext,
  type ActivityPaneValue,
} from '../stage-layout/activity-pane-context';

const api = vi.hoisted(() => ({ join: vi.fn() }));
vi.mock('@tuturuuu/internal-api/meet-whiteboard', () => ({
  joinMeetWhiteboard: api.join,
}));
vi.mock('../../../../../whiteboard/src/react/excalidraw-canvas', () => ({
  default: (props: Record<string, any>) => {
    props.excalidrawAPI?.({
      getSceneElements: () => [],
      getAppState: () => ({}),
      getFiles: () => ({}),
      updateScene: () => {},
      addFiles: () => {},
    });
    return <div data-testid="canvas" lang={props.langCode} />;
  },
}));
vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: vi.fn() } }));

const { BoardRoom } = await import('./board-room');
const boardId = '33333333-4444-4555-8666-777777777777';

const sockets: { url: string; protocols: string[] }[] = [];
beforeEach(() => {
  sockets.length = 0;
  class FakeSocket {
    readyState = 0;
    onopen: null | (() => void) = null;
    onclose: null | (() => void) = null;
    onerror: null | (() => void) = null;
    onmessage: null | ((e: { data: string }) => void) = null;
    constructor(url: string, protocols: string[]) {
      sockets.push({ url, protocols });
    }
    send() {}
    close() {}
  }
  vi.stubGlobal('WebSocket', FakeSocket);
  api.join.mockResolvedValue({
    endpoint: 'wss://meet-realtime.tuturuuu.com/whiteboard',
    token: 'abc.def',
    role: 'edit',
    refreshSeconds: 60,
    board: { id: boardId, title: 'Plan' },
    user: { id: 'u', displayName: 'U' },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderRoom(pane?: ActivityPaneValue, locale = 'en') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale={locale} messages={messages}>
        <ActivityPaneContext.Provider value={pane ?? null}>
          <BoardRoom
            meetingId="m"
            boardId={boardId}
            title="Plan"
            onBack={() => {}}
            onClosed={() => {}}
          />
        </ActivityPaneContext.Provider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('puts its name and actions in the pane title row', async () => {
  const headerSlot = document.body.appendChild(document.createElement('div'));
  const setHeaderTitle = vi.fn();
  renderRoom({
    activityId: 'board',
    title: 'Whiteboard',
    active: true,
    visible: true,
    sizeClass: 'wide',
    short: false,
    maximized: false,
    headerSlot,
    setHeaderTitle,
    toggleMaximize: () => {},
    close: () => {},
  });
  await screen.findByTestId('canvas');
  expect(setHeaderTitle).toHaveBeenCalledWith('Plan');
  expect(
    within(headerSlot).getByRole('button', { name: 'All boards' })
  ).toBeTruthy();
  // No second bar repeats the name over the canvas.
  expect(screen.queryByText('Plan')).toBeNull();
  cleanup();
  expect(setHeaderTitle).toHaveBeenLastCalledWith(null);
  headerSlot.remove();
});

it('keeps its name and actions in its own header outside a pane', async () => {
  renderRoom();
  await screen.findByTestId('canvas');
  expect(screen.getByRole('heading', { name: 'Plan' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'All boards' })).toBeTruthy();
});

it('passes the Vietnamese room locale to the canvas', async () => {
  renderRoom(undefined, 'vi');
  expect((await screen.findByTestId('canvas')).lang).toBe('vi-VN');
});

it('says nothing once connected', async () => {
  expect(messages.meet.collaboration).not.toHaveProperty('board_live');
  let editorStatus: ((status: { isConnected: boolean }) => void) | undefined;
  vi.resetModules();
  vi.doMock('@tuturuuu/whiteboard/react', () => ({
    WhiteboardEditor: (props: {
      onStatusChange: (status: { isConnected: boolean }) => void;
    }) => {
      editorStatus = props.onStatusChange;
      return <div data-testid="canvas" />;
    },
  }));
  const { BoardRoom: Room } = await import('./board-room');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Room
          meetingId="m"
          boardId={boardId}
          title="Plan"
          onBack={() => {}}
          onClosed={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  await screen.findByTestId('canvas');
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.collaboration.board_connecting
  );
  act(() => editorStatus?.({ isConnected: true }));
  expect(screen.getByRole('status').textContent).toBe('');
  act(() => editorStatus?.({ isConnected: false }));
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.collaboration.board_offline
  );
  vi.doUnmock('@tuturuuu/whiteboard/react');
});

it('opens the board socket with the ticket as a subprotocol', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <BoardRoom
          meetingId="m"
          boardId={boardId}
          title="Plan"
          onBack={() => {}}
          onClosed={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  await screen.findByTestId('canvas');
  await waitFor(() => expect(sockets).toHaveLength(1));
  expect(sockets[0]).toEqual({
    url: 'wss://meet-realtime.tuturuuu.com/whiteboard',
    protocols: ['tuturuuu.whiteboard', 'bearer.abc.def'],
  });
  expect(screen.getByRole('status').textContent).not.toBe('');
});

it('says so when the browser refuses the socket', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  class Refusing {
    constructor() {
      throw new SyntaxError('refused');
    }
  }
  vi.stubGlobal('WebSocket', Refusing);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <BoardRoom
          meetingId="m"
          boardId={boardId}
          title="Plan"
          onBack={() => {}}
          onClosed={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  await screen.findByTestId('canvas');
  await vi.advanceTimersByTimeAsync(40_000);
  expect(await screen.findByText('Could not connect')).toBeTruthy();
  vi.useRealTimers();
});
