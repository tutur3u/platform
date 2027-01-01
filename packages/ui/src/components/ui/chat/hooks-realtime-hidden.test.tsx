import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Runs the hooks with the real connection, down to the browser's own
 * `fetch`, `WebSocket` and `EventSource`, so nothing in between can connect.
 */
const WS = '00000000-0000-4000-8000-0000000000a1';
const OTHER_WS = '00000000-0000-4000-8000-0000000000a2';
const SELF = '00000000-0000-4000-8000-000000000001';
const ROOM = '00000000-0000-4000-8000-0000000000c1';
const MESSAGE = '00000000-0000-4000-8000-0000000000d1';

class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: unknown[] = [];

  constructor(readonly url: string) {
    super();
    FakeSocket.all.push(this);
  }

  close() {
    this.readyState = 3;
  }

  frame(frame: object) {
    this.readyState = 1;
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(frame) })
    );
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
}

const eventSource = vi.fn();
let requests: string[];
let workerEnabled: boolean;
let visibility: DocumentVisibilityState;

const live = () => FakeSocket.all.filter(({ readyState }) => readyState < 2);
const tickets = () => requests.filter((url) => url.includes('/ticket'));
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function turn(next: DocumentVisibilityState) {
  visibility = next;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
}

/** Opens Chat on a new page: a fresh copy of the client that saw nothing. */
async function openChat() {
  vi.resetModules();
  const { useChatRealtime } = await import('./hooks-realtime.js');
  const { useMarkVisibleConversationRead } =
    await import('./use-mark-visible-conversation-read.js');
  const queryClient = new QueryClient();
  const refetch = vi.spyOn(queryClient, 'refetchQueries');
  const hook = renderHook(
    ({ wsId }) => {
      useMarkVisibleConversationRead({
        conversationId: ROOM,
        messageId: MESSAGE,
        wsId,
      });
      return useChatRealtime(wsId, { activeConversationId: ROOM });
    },
    {
      initialProps: { wsId: WS },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    }
  );
  await settle();
  return { ...hook, refetch };
}

const ready = (room: string) => ({
  expiresAt: 0,
  room,
  t: 'ready',
  userId: SELF,
});

beforeEach(() => {
  FakeSocket.all = [];
  requests = [];
  workerEnabled = true;
  visibility = 'hidden';
  eventSource.mockReset();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility
  );
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal(
    'EventSource',
    class {
      close = vi.fn();
      constructor(url: string) {
        eventSource(url);
      }
    }
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      requests.push(url);
      return Response.json(
        url.includes('/ticket')
          ? workerEnabled
            ? {
                enabled: true,
                expiresAt: new Date().toISOString(),
                ticket: 'signed.ticket',
                url: `wss://chat-realtime.test/v1/connect${new URL(url, 'https://chat.test').search}`,
              }
            : { enabled: false }
          : { conversation: { id: ROOM } }
      );
    })
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Chat on a page loaded out of sight', () => {
  it('sends nothing until it is first shown, then connects each room once', async () => {
    const { refetch, unmount } = await openChat();
    act(() => window.dispatchEvent(new Event('online')));
    await settle();
    expect(requests).toEqual([]);
    expect(FakeSocket.all).toHaveLength(0);
    expect(eventSource).not.toHaveBeenCalled();

    await turn('visible');
    expect(tickets()).toHaveLength(2);
    expect(live()).toHaveLength(2);
    expect(requests.filter((url) => url.endsWith('/read'))).toHaveLength(1);
    expect(refetch).toHaveBeenCalled();
    unmount();
  });

  it('keeps the connection and reports background when hidden again', async () => {
    const { refetch, unmount } = await openChat();
    await turn('visible');
    const room = FakeSocket.all.find(({ url }) => url.includes(ROOM))!;
    act(() => {
      for (const socket of FakeSocket.all)
        socket.frame(ready(socket === room ? 'conversation' : 'inbox'));
    });
    const list = FakeSocket.all.find((socket) => socket !== room)!;
    expect(room.sent).toEqual([{ state: 'foreground', t: 'presence' }]);
    expect(list.sent).toEqual([{ state: 'foreground', t: 'presence' }]);
    await turn('hidden');
    expect(live()).toHaveLength(2);
    expect(room.sent.slice(1)).toEqual([
      { state: 'background', t: 'presence' },
    ]);

    expect(list.sent).toEqual(room.sent);

    refetch.mockClear();
    await turn('visible');
    expect(room.sent.at(-1)).toEqual({ state: 'foreground', t: 'presence' });
    expect(list.sent).toEqual(room.sent);
    expect(FakeSocket.all).toHaveLength(2);
    expect(refetch).toHaveBeenCalled();
    unmount();
  });

  it('leaves the local stream closed until it is shown', async () => {
    workerEnabled = false;
    const { unmount } = await openChat();
    expect(eventSource).not.toHaveBeenCalled();
    await turn('visible');
    expect(eventSource).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('connects only the workspace that is open when it is shown', async () => {
    const { rerender, unmount } = await openChat();
    rerender({ wsId: OTHER_WS });
    await turn('visible');
    expect(tickets()).toHaveLength(2);
    for (const url of tickets()) expect(url).toContain(OTHER_WS);
    unmount();
  });

  it('never connects when the page is left first, as on sign-out', async () => {
    const { unmount } = await openChat();
    unmount();
    await turn('visible');
    expect(requests).toEqual([]);
    expect(FakeSocket.all).toHaveLength(0);
  });
});

describe('Chat on a page someone has seen', () => {
  beforeEach(() => {
    visibility = 'visible';
  });

  it('connects at once, and in the background after a change of workspace', async () => {
    const { rerender, unmount } = await openChat();
    const before = live();
    expect(before).toHaveLength(2);

    await turn('hidden');
    rerender({ wsId: OTHER_WS });
    await settle();
    for (const socket of before) expect(socket.readyState).toBe(3);
    expect(live()).toHaveLength(2);
    unmount();
  });

  it('says it is out of sight when it reconnects there', async () => {
    const { rerender, unmount } = await openChat();
    await turn('hidden');
    rerender({ wsId: OTHER_WS });
    await settle();
    const room = live().find(({ url }) => url.includes(ROOM))!;
    act(() => room.frame(ready('conversation')));
    expect(room.sent).toEqual([{ state: 'background', t: 'presence' }]);
    unmount();
  });

  it('ends every connection when Chat closes, as on an account switch', async () => {
    const { unmount } = await openChat();
    unmount();
    expect(FakeSocket.all).toHaveLength(2);
    expect(live()).toHaveLength(0);
  });
});
