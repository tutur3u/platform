import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMarkVisibleConversationRead } from './use-mark-visible-conversation-read';

const markRead = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  markWorkspaceChatConversationRead: markRead,
}));

let visibility: DocumentVisibilityState;

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function renderRead(
  initial: Partial<Parameters<typeof useMarkVisibleConversationRead>[0]> = {}
) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StrictMode>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </StrictMode>
  );
  return renderHook(useMarkVisibleConversationRead, {
    initialProps: {
      conversationId: 'chat-1',
      messageId: 'message-1',
      wsId: 'ws',
      ...initial,
    },
    wrapper,
  });
}

beforeEach(() => {
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility
  );
  markRead.mockResolvedValue({ conversation: { id: 'chat-1' } });
});

afterEach(() => {
  vi.restoreAllMocks();
  markRead.mockReset();
});

describe('useMarkVisibleConversationRead', () => {
  it('marks the newest message once while the page is visible', async () => {
    renderRead();
    await settle();
    expect(markRead.mock.calls).toEqual([
      ['ws', 'chat-1', { messageId: 'message-1' }],
    ]);
  });

  it('leaves a page loaded out of sight unread until it is shown', async () => {
    visibility = 'hidden';
    renderRead();
    await settle();
    expect(markRead).not.toHaveBeenCalled();

    setVisibility('visible');
    await settle();
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it('keeps messages that arrive in a background tab unread', async () => {
    const { rerender } = renderRead();
    await settle();
    setVisibility('hidden');
    for (const messageId of ['message-2', 'message-3']) {
      rerender({ conversationId: 'chat-1', messageId, wsId: 'ws' });
      await settle();
    }
    expect(markRead).toHaveBeenCalledTimes(1);

    setVisibility('visible');
    await settle();
    expect(markRead).toHaveBeenCalledTimes(2);
    expect(markRead).toHaveBeenLastCalledWith('ws', 'chat-1', {
      messageId: 'message-3',
    });
  });

  it('sends nothing again on coming back when nothing is new', async () => {
    renderRead();
    await settle();
    setVisibility('hidden');
    setVisibility('visible');
    await settle();
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it('tries again on coming back after a mark failed', async () => {
    markRead.mockRejectedValueOnce(new Error('offline'));
    renderRead();
    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(1));
    await settle();
    setVisibility('hidden');
    setVisibility('visible');
    await settle();
    expect(markRead).toHaveBeenCalledTimes(2);
  });

  it('notices a page hidden before it could listen', async () => {
    const client = new QueryClient();
    const { rerender } = renderHook(
      (props: { messageId: string | null }) => {
        const result = useMarkVisibleConversationRead({
          conversationId: 'chat-1',
          wsId: 'ws',
          ...props,
        });
        // Hidden after the first render, before effects run: no event comes.
        visibility = 'hidden';
        return result;
      },
      {
        initialProps: { messageId: null as string | null },
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );
    rerender({ messageId: 'message-1' });
    await settle();
    expect(markRead).not.toHaveBeenCalled();
  });

  it('marks nothing without a conversation it may mark', async () => {
    renderRead({ conversationId: null });
    await settle();
    expect(markRead).not.toHaveBeenCalled();
  });
});
